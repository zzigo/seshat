import 'foliate-js/view.js';
import { epubDocumentAppearance, epubDocumentThemeCss } from '../lib/epub-appearance';
import type { NarrationHeading } from '../lib/narration-structure';
import type { ReaderCommandDetail, ReaderControlsState, ReaderPlayFromDetail } from '../lib/reader-controls';
import { normalizeReaderSearchText, readerTextMatchOffsets, type ReaderSearchRequestDetail, type ReaderSearchResultDetail } from '../lib/reader-search';
import { updateReadingLocation, type ReadingLocation } from '../lib/reading-progress';
import { annotationColors, type Annotation } from './annotations';
import type { Sentence } from './read-aloud';

type SaveState = (message: string, tone?: 'ready' | 'saving' | 'error') => void;
type ReadingPreferences = { flow: 'paginated' | 'scrolled'; fontScale: number };
type TocItem = { label?: string; href?: string; subitems?: TocItem[] };
type RelocateDetail = { cfi?: string; fraction?: number; index?: number; tocItem?: { label?: string } };
type EpubSection = { linear?: string; createDocument?: () => Promise<Document> };
type ReaderSourceDetail = {
  kind?: string;
  load?: () => Promise<string>;
  headings?: () => Promise<NarrationHeading[]>;
  initialOffset?: () => Promise<number | null> | number | null;
};
type ReaderLocationDetail = { text?: string; start?: number };
type ReaderSectionShiftDetail = { delta: number; currentOffset?: number; targetOffset?: number };
type EpubAnchor = {
  quote: string; prefix: string; suffix: string; startOffset: number; endOffset: number;
  sourceKind: 'epub'; locator: string; rects: Array<{ x: number; y: number; width: number; height: number }>;
};
type FoliateView = HTMLElement & {
  open(input: File | string): Promise<void>;
  init(options: { lastLocation?: string; showTextStart?: boolean }): Promise<void>;
  close(): void;
  prev(): Promise<void>;
  next(): Promise<void>;
  goTo(target: string | number | { fraction: number }): Promise<void>;
  book?: { toc?: TocItem[]; sections?: EpubSection[] };
  renderer?: HTMLElement & { getContents?: () => Array<{ doc: Document; index?: number }> };
};

const clampScale = (value: unknown): number => Math.max(.7, Math.min(2, Number(value) || 1));
const blockSelector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,dt,dd,td,th,pre';
const normalizeMatch = (value: string): string => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
const documentText = (doc: Document): string => {
  const root = (doc.body || doc.documentElement)?.cloneNode(true) as HTMLElement | undefined;
  if (!root) return '';
  root.querySelectorAll('script,style,noscript,template,svg,nav,[hidden],[aria-hidden="true"]').forEach((node) => node.remove());
  root.querySelectorAll('br').forEach((node) => node.replaceWith(root.ownerDocument.createTextNode('\n')));
  root.querySelectorAll(blockSelector).forEach((node) => node.append(root.ownerDocument.createTextNode('\n\n')));
  return String(root.textContent || '').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};
const readingBlock = (doc: Document, text: string): HTMLElement | null => {
  const needle = normalizeMatch(text); if (!needle) return null;
  const words = needle.split(' ').filter((word) => word.length > 3).slice(0, 10);
  let best: { element: HTMLElement; score: number } | null = null;
  for (const element of doc.querySelectorAll<HTMLElement>(blockSelector)) {
    const candidate = normalizeMatch(element.textContent || ''); if (!candidate) continue;
    const score = (candidate.includes(needle) || needle.includes(candidate) ? 100 : 0) + words.filter((word) => candidate.includes(word)).length;
    if (!best || score > best.score) best = { element, score };
  }
  return best && best.score >= Math.min(3, words.length) ? best.element : null;
};

export async function mountEpubReader(
  element: HTMLElement,
  referenceId: string,
  title: string,
  setSaveState: SaveState,
): Promise<() => void> {
  const controller = new AbortController();
  let disposed = false;
  let saveTimer = 0;
  let lastLocation = '';
  let lastFraction = 0;
  let readingLocation: ReadingLocation = {};
  let preferences: ReadingPreferences = { flow: 'paginated', fontScale: 1 };
  let inverted = false;
  const contentDocuments = new Set<Document>();
  let signalBookReady: () => void = () => {};
  const bookReady = new Promise<void>((resolve) => { signalBookReady = resolve; });
  let textPromise: Promise<string> | null = null;
  let sectionRanges: Array<{ index: number; start: number; end: number }> = [];
  let readerHeadings: NarrationHeading[] = [];
  let pendingLocation: { index: number; text: string } | null = null;
  let searchQuery = '',searchMatches:Array<{sectionIndex:number;offset:number}>=[],activeSearchMatch=-1,pendingSearch:{sectionIndex:number;query:string}|null=null;
  let currentSectionIndex = 0;
  let currentChapter = 'cap';
  let lastNavigatedPage = -1;
  let lastNavigatedTime = 0;
  let epubAnnotations: Annotation[] = [];
  const contentIndexes = new WeakMap<Document, number>();
  const pointerStarts = new WeakMap<Document, { x: number; y: number }>();

  element.classList.add('pod-epub-body');
  const shell = document.createElement('div'); shell.className = 'seshat-epub-shell';
  const sidebar = document.createElement('aside'); sidebar.className = 'epub-toc'; sidebar.hidden = true;
  const tocHeading = document.createElement('strong'); tocHeading.textContent = 'Contents'; sidebar.appendChild(tocHeading);
  const stage = document.createElement('section'); stage.className = 'epub-stage';
  const controls = document.createElement('header'); controls.className = 'epub-controls';
  const tocButton = document.createElement('button'); tocButton.type = 'button'; tocButton.textContent = '☰'; tocButton.title = 'Table of contents';
  const previous = document.createElement('button'); previous.type = 'button'; previous.textContent = '←'; previous.title = 'Previous page';
  const next = document.createElement('button'); next.type = 'button'; next.textContent = '→'; next.title = 'Next page';
  const progress = document.createElement('span'); progress.className = 'epub-progress'; progress.textContent = 'Opening EPUB…';
  const flow = document.createElement('select'); flow.title = 'Reading flow'; flow.setAttribute('aria-label', 'Reading flow');
  flow.append(new Option('Pages', 'paginated'), new Option('Scroll', 'scrolled'));
  const smaller = document.createElement('button'); smaller.type = 'button'; smaller.textContent = 'A−'; smaller.title = 'Smaller text';
  const scale = document.createElement('span'); scale.className = 'epub-scale';
  const larger = document.createElement('button'); larger.type = 'button'; larger.textContent = 'A+'; larger.title = 'Larger text';
  controls.append(tocButton, previous, next, progress, flow, smaller, scale, larger);
  const readingSurface = document.createElement('div'); readingSurface.className = 'epub-reading-surface';
  const view = document.createElement('foliate-view') as FoliateView; view.tabIndex = 0; readingSurface.appendChild(view);
  stage.append(controls, readingSurface); shell.append(sidebar, stage); element.appendChild(shell);
  const pod = element.parentElement;
  const externalControls = Boolean(element.closest('[data-dashboard-reader]'));
  controls.hidden = externalControls; stage.classList.toggle('external-controls', externalControls);

  const emitControls = () => pod?.dispatchEvent(new CustomEvent<ReaderControlsState>('seshat:reader-controls', { detail: {
    format: 'epub', chapter: currentChapter, pageLabel: progress.textContent || 'Reading', progress:lastFraction, flow: preferences.flow, fontScale: preferences.fontScale,
  } }));

  const loadReaderText = async () => {
    await bookReady;
    if (textPromise) return textPromise;
    textPromise = (async () => {
      const sections = view.book?.sections || []; const parts: string[] = []; sectionRanges = []; readerHeadings = []; let offset = 0;
      for (let index = 0; index < sections.length; index += 1) {
        const section = sections[index]; if (!section.createDocument || section.linear === 'no') continue;
        const sectionDocument=await section.createDocument(),text = documentText(sectionDocument); if (!text) continue;
        if (parts.length) offset += 2;
        const start = offset;let headingCursor=0;
        sectionDocument.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6').forEach((heading,headingIndex)=>{const title=String(heading.textContent||'').replace(/\s+/g,' ').trim();if(!title)return;const local=text.toLocaleLowerCase().indexOf(title.toLocaleLowerCase(),headingCursor);if(local<0)return;headingCursor=local+title.length;readerHeadings.push({id:`epub:${index}:${headingIndex}`,title,level:Number(heading.tagName.slice(1))||1,kind:Number(heading.tagName.slice(1))===1?'chapter':'section',offset:start+local});});
        parts.push(text); offset += text.length; sectionRanges.push({ index, start, end: offset });
      }
      const text = parts.join('\n\n'); if (!text) throw new Error('This EPUB contains no readable text.'); return text;
    })();
    return textPromise;
  };
  const clearReadingMarker = () => contentDocuments.forEach((doc) => {
    doc.querySelectorAll('[data-seshat-read-aloud]').forEach((node) => node.removeAttribute('data-seshat-read-aloud'));
    doc.getElementById('seshat-word-dot')?.remove();
  });
  const clearPlayTooltip = () => contentDocuments.forEach((doc) => doc.querySelectorAll('.seshat-play-from-tooltip').forEach((node) => node.remove()));
  const clearAnnotationPalettes = () => contentDocuments.forEach((doc) => doc.querySelectorAll('.seshat-annotation-palette').forEach((node) => node.remove()));
  const hexToRgba = (hex: string, alpha = 0.45) => {
    const clean = (hex || '').replace('#', '').trim();
    if (clean.length === 3) {
      const r = parseInt(clean[0] + clean[0], 16) || 255;
      const g = parseInt(clean[1] + clean[1], 16) || 212;
      const b = parseInt(clean[2] + clean[2], 16) || 0;
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16) || 255;
      const g = parseInt(clean.slice(2, 4), 16) || 212;
      const b = parseInt(clean.slice(4, 6), 16) || 0;
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return `rgba(255, 212, 0, ${alpha})`;
  };
  const docAnnotations = new Map<Document, Array<{ annotation: Annotation; range: Range }>>();
  const annotationHighlightName = (id: string) => `seshat-epub-annotation-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const textRangeForQuote = (doc: Document, quote: string, expectedStart = -1): Range | null => {
    if (!doc.body || !quote) return null;
    const walker = doc.createTreeWalker(doc.body, doc.defaultView?.NodeFilter.SHOW_TEXT || 4);
    const nodes: Text[] = []; let node: Node | null;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (parent?.closest('.seshat-annotation-palette,script,style,noscript')) continue;
      nodes.push(node as Text);
    }
    const source = nodes.map((item) => item.data).join('');
    let start = expectedStart >= 0 && source.slice(expectedStart, expectedStart + quote.length) === quote ? expectedStart : source.indexOf(quote);
    if (start < 0) {
      const trimmed = quote.trim();
      start = source.indexOf(trimmed);
      if (start >= 0) quote = trimmed;
    }
    if (start < 0) {
      const normQuote = quote.replace(/\s+/g, ' ').trim();
      let normSource = '';
      const indexMap: number[] = [];
      for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (/\s/.test(char)) {
          if (normSource.length > 0 && normSource[normSource.length - 1] !== ' ') {
            indexMap.push(i);
            normSource += ' ';
          }
        } else {
          indexMap.push(i);
          normSource += char;
        }
      }
      const normIdx = normSource.indexOf(normQuote);
      if (normIdx >= 0) {
        start = indexMap[normIdx];
        const endMapped = indexMap[Math.min(indexMap.length - 1, normIdx + normQuote.length - 1)] ?? (start + quote.length);
        quote = source.slice(start, endMapped + 1);
      }
    }
    if (start < 0) return null;
    const end = start + quote.length; let cursor = 0; let startNode: Text | null = null; let endNode: Text | null = null; let startInNode = 0; let endInNode = 0;
    for (const item of nodes) {
      const next = cursor + item.data.length;
      if (!startNode && start >= cursor && start <= next) { startNode = item; startInNode = Math.min(item.data.length, start - cursor); }
      if (endNode === null && end >= cursor && end <= next) { endNode = item; endInNode = Math.min(item.data.length, end - cursor); break; }
      cursor = next;
    }
    if (!startNode || !endNode) return null;
    const range = doc.createRange(); range.setStart(startNode, startInNode); range.setEnd(endNode, endInNode); return range;
  };
  const renderEpubAnnotations = (doc: Document, index = contentIndexes.get(doc) ?? currentSectionIndex) => {
    doc.querySelectorAll('.seshat-reading-mark').forEach((node) => node.remove());
    const registry = (doc.defaultView as any)?.CSS?.highlights;
    const Highlight = (doc.defaultView as any)?.Highlight;
    const matching = epubAnnotations.filter((item) => {
      if (item.locator === `epub-section:${index}`) return true;
      if (item.locator?.includes('epubcfi')) {
        const m = item.locator.match(/\/6\/(\d+)!/);
        if (m && Math.max(0, Math.floor(parseInt(m[1], 10) / 2) - 1) === index) return true;
      }
      if (item.quote && textRangeForQuote(doc, item.quote, item.startOffset)) return true;
      return false;
    });
    if (!matching.length) return;

    let style = doc.getElementById('seshat-epub-annotation-styles') as HTMLStyleElement | null;
    if (!style) {
      style = doc.createElement('style');
      style.id = 'seshat-epub-annotation-styles';
      (doc.head || doc.documentElement).appendChild(style);
    }
    const rules: string[] = [];
    const collected: Array<{ annotation: Annotation; range: Range }> = [];
    matching.forEach((annotation) => {
      const range = textRangeForQuote(doc, annotation.quote, annotation.startOffset);
      if (range) collected.push({ annotation, range });
    });
    docAnnotations.set(doc, collected);

    if (registry && typeof Highlight === 'function') {
      collected.forEach(({ annotation, range }) => {
        const name = annotationHighlightName(annotation.id);
        registry.delete(name);
        registry.set(name, new Highlight(range));
        const color = annotation.color || '#ffd400';
        if (annotation.noteType === 'reading-mark') {
          rules.push(`::highlight(${name}){background-color:rgba(239,68,68,0.25)!important;text-decoration:underline 2px #ef4444!important;text-underline-offset:3px!important;color:inherit!important}`);
        } else {
          rules.push(`::highlight(${name}){background-color:${hexToRgba(color, 0.45)}!important;color:inherit!important}`);
        }
      });
      style.textContent = rules.join('');
    }

    collected.forEach(({ annotation, range }) => {
      if (annotation.noteType === 'reading-mark') {
        try {
          const flag = doc.createElement('span');
          flag.className = 'seshat-reading-mark';
          flag.dataset.annotationId = annotation.id;
          flag.title = 'Reading mark · click to edit note';
          flag.setAttribute('aria-label', 'Reading mark');
          flag.innerHTML = `<svg viewBox="0 0 14 18" width="12" height="15" aria-hidden="true" style="fill:#ef4444;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.4));display:inline-block;vertical-align:-2px;margin-right:4px;"><path d="M0 0h14v18l-7-5-7 5V0z"/></svg>`;
          flag.addEventListener('click', (e) => {
            e.stopPropagation();
            window.dispatchEvent(new CustomEvent('seshat:request-edit-annotation', { detail: { referenceId, annotationId: annotation.id } }));
          });
          const flagRange = range.cloneRange();
          flagRange.collapse(true);
          flagRange.insertNode(flag);
        } catch {}
      }
    });
  };
  const anchorFromEpubSelection = (doc: Document): EpubAnchor | null => {
    const selection = doc.defaultView?.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    if (!doc.body?.contains(range.commonAncestorContainer)) return null;
    const quote = selection.toString();
    if (!quote.trim()) return null;
    const walker = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_TEXT);
    let localStart = 0;
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (parent?.closest('.seshat-annotation-palette,.seshat-reading-mark,script,style,noscript')) continue;
      if (node === range.startContainer) {
        localStart += range.startOffset;
        break;
      }
      localStart += (node.textContent || '').length;
    }
    const localEnd = localStart + quote.length;
    const sectionText = doc.body.textContent || '';
    const index = contentIndexes.get(doc) ?? currentSectionIndex;
    return {
      quote,
      startOffset: localStart,
      endOffset: localEnd,
      sourceKind: 'epub',
      locator: `epub-section:${index}`,
      rects: [],
      prefix: sectionText.slice(Math.max(0, localStart - 250), localStart),
      suffix: sectionText.slice(localEnd, localEnd + 250)
    };
  };
  const saveEpubAnnotation = async (doc: Document, anchor: EpubAnchor, color: typeof annotationColors[number], details:Record<string,unknown> = {}):Promise<Annotation|null> => {
    doc.querySelectorAll('.seshat-annotation-palette').forEach((node)=>node.remove());clearAnnotationPalettes(); setSaveState('saving EPUB annotation…', 'saving');
    const response = await fetch(`/api/library/${referenceId}/annotations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...anchor, color: color.hex, category: color.category, ...details }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { setSaveState(result.error || 'EPUB annotation could not be saved', 'error'); return null; }
    epubAnnotations.push(result.annotation); renderEpubAnnotations(doc); doc.defaultView?.getSelection()?.removeAllRanges(); setSaveState('EPUB annotation saved');
    window.dispatchEvent(new CustomEvent('seshat:annotations-changed', { detail: { referenceId } }));
    return result.annotation;
  };
  const saveEpubComment = async (doc:Document,anchor:EpubAnchor) => {
    const annotation=await saveEpubAnnotation(doc,anchor,annotationColors[7],{note:'',reviewStatus:'captured'});if(!annotation)return;
    window.dispatchEvent(new CustomEvent('seshat:request-edit-annotation',{detail:{referenceId,annotationId:annotation.id}}));
  };
  const showEpubAnnotationPalette = (doc: Document, pointer?: { clientX: number; clientY: number }): boolean => {
    const anchor = anchorFromEpubSelection(doc);
    if (!anchor || !doc.body) return false;
    clearPlayTooltip();
    clearAnnotationPalettes();
    const selection = doc.defaultView!.getSelection()!;
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const palette = doc.createElement('div');
    palette.className = 'seshat-annotation-palette';
    palette.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });

    annotationColors.forEach((color, index) => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.title = `${index + 1} · ${color.label}`;
      button.setAttribute('aria-label', button.title);
      button.dataset.annotationKey = String(index + 1);
      const dot = doc.createElement('i');
      dot.style.background = color.hex;
      const key = doc.createElement('small');
      key.textContent = String(index + 1);
      button.append(dot, key);
      const trigger = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        void saveEpubAnnotation(doc, anchor, color);
      };
      button.addEventListener('pointerup', trigger);
      button.addEventListener('click', trigger);
      palette.appendChild(button);
    });

    const comment = doc.createElement('button');
    comment.type = 'button';
    comment.className = 'seshat-annotation-comment';
    comment.dataset.annotationKey = 'm';
    comment.title = 'M · Comment';
    comment.setAttribute('aria-label', comment.title);
    comment.textContent = 'M';
    const triggerComment = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      void saveEpubComment(doc, anchor);
    };
    comment.addEventListener('pointerup', triggerComment);
    comment.addEventListener('click', triggerComment);
    palette.appendChild(comment);

    doc.body.appendChild(palette);
    const bounds = palette.getBoundingClientRect();
    const width = doc.defaultView?.innerWidth || 320;
    const height = doc.defaultView?.innerHeight || 480;
    const mobileLift = doc.defaultView?.matchMedia('(pointer: coarse)').matches ? 58 : 8;

    const renderer = view.renderer as any;
    const pageSize = typeof renderer?.size === 'number' && renderer.size > 0 ? renderer.size : 0;
    let targetX = pointer ? pointer.clientX - bounds.width / 2 : (pageSize > 0 ? (rect.left % pageSize) : rect.left);
    let targetY = pointer ? pointer.clientY - bounds.height - mobileLift : (rect.top - bounds.height - mobileLift);

    if (targetY < 8) {
      targetY = pointer ? pointer.clientY + 18 : Math.min(height - bounds.height - 8, rect.bottom + 8);
    }
    palette.style.left = `${Math.max(8, Math.min(targetX, width - bounds.width - 8))}px`;
    palette.style.top = `${Math.max(8, Math.min(height - bounds.height - 8, targetY))}px`;
    return true;
  };
  const markReading = (doc: Document, text: string) => {
    const target = readingBlock(doc, text); if (!target) return;
    doc.querySelectorAll('[data-seshat-read-aloud]').forEach((node) => {
      if (node !== target) node.removeAttribute('data-seshat-read-aloud');
    });
    target.setAttribute('data-seshat-read-aloud', '');
    if (preferences.flow !== 'paginated') {
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    }
  };
  const findWordRangeInElement = (target: HTMLElement, word: string, sentenceText = '', charIndexInSentence = 0): Range | null => {
    if (!target) return null;
    const cleanWord = (word || '').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (!cleanWord) return null;
    const doc = target.ownerDocument;
    const walker = doc.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    const textNodes: Array<{ node: Text; start: number; end: number }> = [];
    let fullText = '';
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const textNode = node as Text;
      const str = textNode.data;
      const start = fullText.length;
      fullText += str;
      textNodes.push({ node: textNode, start, end: fullText.length });
    }
    if (!fullText) return null;

    const lowerFull = fullText.toLocaleLowerCase();
    const lowerWord = cleanWord.toLocaleLowerCase();

    let sentenceOffset = 0;
    const lowerSentence = (sentenceText || '').toLocaleLowerCase().trim();
    if (lowerSentence) {
      const snippet = lowerSentence.slice(0, Math.min(32, lowerSentence.length));
      const found = lowerFull.indexOf(snippet);
      if (found >= 0) sentenceOffset = found;
    }
    const expectedTargetOffset = sentenceOffset + Math.max(0, charIndexInSentence);

    let bestOffset = -1;
    let minDiff = Infinity;
    let searchFrom = Math.max(0, sentenceOffset - 25);
    const searchLimit = sentenceOffset + (lowerSentence ? lowerSentence.length + 35 : 200);

    while (searchFrom < searchLimit) {
      const idx = lowerFull.indexOf(lowerWord, searchFrom);
      if (idx < 0 || idx > searchLimit) break;
      const diff = Math.abs(idx - expectedTargetOffset);
      if (diff < minDiff) {
        minDiff = diff;
        bestOffset = idx;
      }
      searchFrom = idx + 1;
    }

    if (bestOffset < 0) {
      let searchAll = 0;
      while (true) {
        const idx = lowerFull.indexOf(lowerWord, searchAll);
        if (idx < 0) break;
        const diff = Math.abs(idx - expectedTargetOffset);
        if (diff < minDiff) {
          minDiff = diff;
          bestOffset = idx;
        }
        searchAll = idx + 1;
      }
    }
    if (bestOffset < 0) return null;

    const wordStart = bestOffset;
    const wordEnd = bestOffset + cleanWord.length;
    let startNode: Text | null = null;
    let startInNode = 0;
    let endNode: Text | null = null;
    let endInNode = 0;
    for (const item of textNodes) {
      if (!startNode && wordStart >= item.start && wordStart < item.end) {
        startNode = item.node;
        startInNode = wordStart - item.start;
      }
      if (!endNode && wordEnd > item.start && wordEnd <= item.end) {
        endNode = item.node;
        endInNode = wordEnd - item.start;
        break;
      }
    }
    if (!startNode) return null;
    if (!endNode) {
      endNode = startNode;
      endInNode = Math.min(startNode.data.length, startInNode + cleanWord.length);
    }
    const range = doc.createRange();
    range.setStart(startNode, startInNode);
    range.setEnd(endNode, endInNode);
    return range;
  };
  const markWord = (doc: Document, detail: { sentenceText: string; word?: string; charIndex: number }) => {
    const target = readingBlock(doc, detail.sentenceText) || doc.querySelector<HTMLElement>('[data-seshat-read-aloud]');
    if (!target) return;
    if (!target.hasAttribute('data-seshat-read-aloud')) {
      doc.querySelectorAll('[data-seshat-read-aloud]').forEach((el) => {
        if (el !== target) el.removeAttribute('data-seshat-read-aloud');
      });
      target.setAttribute('data-seshat-read-aloud', '');
    }
    const wordRange = findWordRangeInElement(target, detail.word || '', detail.sentenceText, detail.charIndex);
    if (!wordRange) return;
    const initialRange = doc.createRange();
    initialRange.setStart(wordRange.startContainer, wordRange.startOffset);
    const maxEnd = wordRange.startContainer.textContent?.length || (wordRange.startOffset + 1);
    initialRange.setEnd(wordRange.startContainer, Math.min(maxEnd, wordRange.startOffset + 1));
    const rect = initialRange.getBoundingClientRect();
    const activeRect = (rect.width > 0 || rect.height > 0) ? rect : wordRange.getBoundingClientRect();

    let dot = doc.getElementById('seshat-word-dot') as HTMLElement | null;
    if (!dot) {
      dot = doc.createElement('div');
      dot.id = 'seshat-word-dot';
      dot.className = 'seshat-word-dot';
      (doc.body || doc.documentElement).appendChild(dot);
    }
    if (activeRect.width > 0 || activeRect.height > 0) {
      dot.style.left = `${activeRect.left + 2}px`;
      dot.style.top = `${activeRect.bottom - 2}px`;
      dot.style.display = 'block';

      const iframe = doc.defaultView?.frameElement as HTMLElement | null;
      const iframeRect = iframe?.getBoundingClientRect();
      const containerRect = pod?.getBoundingClientRect() || { top: 0, height: window.innerHeight };
      const wordScreenY = (iframeRect ? iframeRect.top : 0) + activeRect.top;
      const ratioY = (wordScreenY - containerRect.top) / Math.max(1, containerRect.height);
      pod?.dispatchEvent(new CustomEvent('seshat:reader-cursor-position', { detail: { ratioY } }));
    }

    if (preferences.flow === 'paginated') {
      const renderer = view.renderer as any;
      const iframe = doc.defaultView?.frameElement as HTMLElement | null;
      const containerRect = (view as HTMLElement).getBoundingClientRect();

      let targetPage = -1;
      if (renderer && typeof renderer.size === 'number' && renderer.size > 0) {
        targetPage = Math.floor(activeRect.left / renderer.size) + 1;
      }
      const currentPage = (renderer && typeof renderer.page === 'number') ? renderer.page : 1;

      let shouldTurn = false;
      if (targetPage > 0) {
        if (targetPage !== currentPage && targetPage !== lastNavigatedPage) {
          shouldTurn = true;
          lastNavigatedPage = targetPage;
        }
      } else if (iframe && containerRect.width > 0) {
        const iframeRect = iframe.getBoundingClientRect();
        const wordScreenX = iframeRect.left + activeRect.left;
        if (wordScreenX < containerRect.left - 5 || wordScreenX >= containerRect.right - 5) {
          const now = Date.now();
          if (now - lastNavigatedTime > 600) {
            shouldTurn = true;
            lastNavigatedTime = now;
          }
        }
      }

      if (shouldTurn && (activeRect.width > 0 || activeRect.height > 0)) {
        if (renderer?.scrollToAnchor) {
          void renderer.scrollToAnchor(initialRange);
        }
      }
    } else {
      const iframe = doc.defaultView?.frameElement as HTMLElement | null;
      const iframeRect = iframe?.getBoundingClientRect();
      const viewRect = (view as HTMLElement).getBoundingClientRect();
      const wordTop = (iframeRect ? iframeRect.top : 0) + activeRect.top;
      const wordBottom = (iframeRect ? iframeRect.top : 0) + activeRect.bottom;
      if (wordBottom > viewRect.bottom - 70 || wordTop < viewRect.top + 40) {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  };
  const handleReaderWord = (event: Event) => {
    const detail = (event as CustomEvent<{ sentenceText: string; word?: string; charIndex: number; start: number; end: number }>).detail;
    if (!detail) return;
    const contents = view.renderer?.getContents?.() || [];
    for (const item of contents) {
      markWord(item.doc, detail);
    }
  };
  const clearSearchMarkers=()=>contentDocuments.forEach((doc)=>doc.querySelectorAll('[data-seshat-search-active]').forEach((node)=>node.removeAttribute('data-seshat-search-active')));
  const markSearch=(doc:Document,query:string)=>{clearSearchMarkers();const target=readingBlock(doc,query);if(!target)return;target.setAttribute('data-seshat-search-active','');target.scrollIntoView({block:'center',inline:'center',behavior:'smooth'});};
  const emitSearch=(detail:Omit<ReaderSearchResultDetail,'query'>)=>pod?.dispatchEvent(new CustomEvent<ReaderSearchResultDetail>('seshat:reader-search-results',{detail:{query:searchQuery,...detail}}));
  const showSearchMatch=(direction:-1|0|1)=>{
    if(!searchMatches.length){activeSearchMatch=-1;pendingSearch=null;clearSearchMarkers();emitSearch({current:0,total:0});return;}
    activeSearchMatch=direction===0&&activeSearchMatch>=0?activeSearchMatch:(activeSearchMatch+direction+searchMatches.length)%searchMatches.length;if(activeSearchMatch<0)activeSearchMatch=0;
    const match=searchMatches[activeSearchMatch];pendingSearch={sectionIndex:match.sectionIndex,query:searchQuery};const visible=view.renderer?.getContents?.().find((item)=>item.index===match.sectionIndex);
    if(visible)markSearch(visible.doc,searchQuery);else void view.goTo(match.sectionIndex).then(()=>window.requestAnimationFrame(()=>{const content=view.renderer?.getContents?.().find((item)=>item.index===match.sectionIndex);if(content)markSearch(content.doc,searchQuery);}));
    emitSearch({current:activeSearchMatch+1,total:searchMatches.length});
  };
  const searchDocument=async(detail:ReaderSearchRequestDetail)=>{
    const query=detail.query.trim(),normalized=normalizeReaderSearchText(query);
    if(!normalized){searchQuery='';searchMatches=[];activeSearchMatch=-1;pendingSearch=null;clearSearchMarkers();emitSearch({current:0,total:0});return;}
    if(normalized===normalizeReaderSearchText(searchQuery)){showSearchMatch(detail.direction||0);return;}
    searchQuery=query;searchMatches=[];activeSearchMatch=-1;pendingSearch=null;clearSearchMarkers();emitSearch({current:0,total:0,searching:true});
    try{
      const source=await loadReaderText();
      for(const section of sectionRanges){readerTextMatchOffsets(source.slice(section.start,section.end),query,Math.max(0,5000-searchMatches.length)).forEach((offset)=>searchMatches.push({sectionIndex:section.index,offset}));if(searchMatches.length>=5000)break;}
      showSearchMatch(0);
    }catch(error){emitSearch({current:0,total:0,error:error instanceof Error?error.message:'Search failed'});}
  };
  const handleReaderSearch=(event:Event)=>void searchDocument((event as CustomEvent<ReaderSearchRequestDetail>).detail||{query:''});
  const provideReaderSource = (event: Event) => {
    const detail = (event as CustomEvent<ReaderSourceDetail>).detail;
    if (!detail || detail.load) return;
    detail.kind = 'epub';
    detail.load = loadReaderText;
    detail.headings = async () => {
      await loadReaderText();
      return readerHeadings;
    };
    detail.initialOffset = async () => {
      await loadReaderText();
      const content = view.renderer?.getContents?.()[0];
      const activeIdx = content?.index ?? currentSectionIndex;
      const section = sectionRanges.find((item) => item.index === activeIdx);
      if (!section) return 0;
      if (content?.doc?.body) {
        try {
          const doc = content.doc;
          const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
          let node: Text | null;
          const renderer = view.renderer as any;
          const isScrolled = preferences.flow === 'scrolled' || Boolean(renderer?.scrolled);
          const currentPage = typeof renderer?.page === 'number' ? renderer.page : 1;
          const pageSize = typeof renderer?.size === 'number' && renderer.size > 0 ? renderer.size : 0;
          const iframe = doc.defaultView?.frameElement as HTMLElement | null;
          const iframeRect = iframe?.getBoundingClientRect();
          const viewRect = (view as HTMLElement).getBoundingClientRect();
          while ((node = walker.nextNode() as Text | null)) {
            const text = node.data.trim();
            if (text.length >= 6) {
              const range = doc.createRange();
              range.selectNodeContents(node);
              const rect = range.getBoundingClientRect();
              if (isScrolled) {
                const topInViewport = (iframeRect ? iframeRect.top : 0) + rect.bottom;
                if (topInViewport >= viewRect.top + 8) {
                  const nodeOffset = doc.body.textContent?.indexOf(text) ?? 0;
                  return section.start + Math.max(0, nodeOffset);
                }
              } else if (pageSize > 0) {
                const page = Math.floor(rect.left / pageSize) + 1;
                if (page >= currentPage) {
                  const nodeOffset = doc.body.textContent?.indexOf(text) ?? 0;
                  return section.start + Math.max(0, nodeOffset);
                }
              } else {
                return section.start;
              }
            }
          }
        } catch {}
      }
      return section.start;
    };
  };
  const locateReaderText = (event: Event) => {
    const detail = (event as CustomEvent<ReaderLocationDetail>).detail || {};
    const start = Number(detail.start);
    const text = String(detail.text || '');
    const section = sectionRanges.find((item) => start >= item.start && start <= item.end);
    if (!section || !text) return;
    pendingLocation = { index: section.index, text };
    const visible = view.renderer?.getContents?.().find((item) => item.index === section.index);
    if (visible) {
      markReading(visible.doc, text);
    } else {
      void view.goTo(section.index).then(() => window.requestAnimationFrame(() => {
        const content = view.renderer?.getContents?.().find((item) => item.index === section.index);
        if (content) markReading(content.doc, text);
      }));
    }
  };
  const clearReaderText = () => { pendingLocation = null; clearReadingMarker(); };
  const sentenceAtPoint = (doc: Document, event: PointerEvent): string => {
    const target = event.target as HTMLElement | null; const block = target?.closest<HTMLElement>(blockSelector) || target; if (!block) return '';
    const text = String(block.textContent || '').replace(/\s+/g, ' ').trim(); if (!text) return '';
    const caret = (doc as any).caretPositionFromPoint?.(event.clientX, event.clientY); const rangeAtPoint = caret ? null : (doc as any).caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = caret?.offsetNode || rangeAtPoint?.startContainer; const offset = caret?.offset ?? rangeAtPoint?.startOffset; let localOffset = 0;
    if (node && block.contains(node) && Number.isFinite(offset)) try { const range = doc.createRange(); range.selectNodeContents(block); range.setEnd(node, offset); localOffset = range.toString().replace(/\s+/g, ' ').length; } catch {}
    try { const segments = [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text)]; return String(segments.find((item) => localOffset >= item.index && localOffset <= item.index + item.segment.length)?.segment || text).trim(); }
    catch { return text; }
  };
  const offerPlayFrom = async (event: PointerEvent, doc: Document) => {
    const start = pointerStarts.get(doc); if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
    const target = event.target as HTMLElement | null; if (!target || target.closest('a,button,input,select,textarea,[contenteditable="true"],.seshat-play-from-tooltip')) return;
    if (doc.defaultView?.getSelection()?.toString().trim()) return;
    await loadReaderText(); const index = contentIndexes.get(doc); const section = sectionRanges.find((item) => item.index === index); const quote = sentenceAtPoint(doc, event); if (!section || !quote || !doc.body) return;
    clearPlayTooltip(); const tooltip = doc.createElement('button'); tooltip.type = 'button'; tooltip.className = 'seshat-play-from-tooltip'; tooltip.textContent = 'Play from here';
    const width = doc.defaultView?.innerWidth || 320, height = doc.defaultView?.innerHeight || 480; tooltip.style.left = `${Math.max(8, Math.min(width - 126, event.clientX + 8))}px`; tooltip.style.top = `${Math.max(8, Math.min(height - 40, event.clientY + 8))}px`;
    tooltip.addEventListener('click', (click) => { click.preventDefault(); click.stopPropagation(); tooltip.remove(); pod?.dispatchEvent(new CustomEvent<ReaderPlayFromDetail>('seshat:reader-play-from', { detail: { quote, sectionStart: section.start, sectionEnd: section.end } })); });
    doc.body.appendChild(tooltip); window.setTimeout(() => tooltip.remove(), 5000);
  };
  const contentPointerDown = (event: Event) => { const pointer = event as PointerEvent; pointerStarts.set(pointer.currentTarget as Document, { x: pointer.clientX, y: pointer.clientY }); };
  const contentPointerUp = (event: Event) => {
    const pointer = event as PointerEvent;
    const doc = (pointer.currentTarget as Document) || (pointer.target as Node)?.ownerDocument;
    if (!doc) return;
    window.setTimeout(() => {
      const sel = doc.defaultView?.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        const ranges = docAnnotations.get(doc) || [];
        let hitAnnotation: Annotation | null = null;
        let clickNode: Node | null = null;
        let clickOffset = 0;
        if (typeof (doc as any).caretRangeFromPoint === 'function') {
          const r = (doc as any).caretRangeFromPoint(pointer.clientX, pointer.clientY);
          if (r) { clickNode = r.startContainer; clickOffset = r.startOffset; }
        } else if (typeof (doc as any).caretPositionFromPoint === 'function') {
          const pos = (doc as any).caretPositionFromPoint(pointer.clientX, pointer.clientY);
          if (pos) { clickNode = pos.offsetNode; clickOffset = pos.offset; }
        }
        if (clickNode) {
          for (const item of ranges) {
            try {
              if (item.range.comparePoint(clickNode, clickOffset) === 0) {
                hitAnnotation = item.annotation;
                break;
              }
            } catch {}
          }
        }
        if (hitAnnotation) {
          window.dispatchEvent(new CustomEvent('seshat:request-edit-annotation', {
            detail: { referenceId, annotationId: hitAnnotation.id }
          }));
          return;
        }
      }
      if (!showEpubAnnotationPalette(doc, { clientX: pointer.clientX, clientY: pointer.clientY })) {
        void offerPlayFrom(pointer, doc);
      }
    }, 40);
  };
  const handleRequestMark = async (event: Event) => {
    event.preventDefault();
    const detail = (event as CustomEvent<{ sentence?: Sentence }>).detail;
    const sentence = detail?.sentence;
    if (!sentence) return;
    const quote = sentence.raw.trim();
    const section = sectionRanges.find((item) => sentence.start >= item.start && sentence.start <= item.end)
      || sectionRanges.find((item) => item.index === currentSectionIndex);
    const sectionIndex = section?.index ?? currentSectionIndex;
    const localStart = section ? Math.max(0, sentence.start - section.start) : 0;
    const localEnd = localStart + quote.length;
    const locator = `epub-section:${sectionIndex}`;

    setSaveState('saving reading mark…', 'saving');
    const response = await fetch(`/api/library/${referenceId}/annotations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        quote,
        startOffset: localStart,
        endOffset: localEnd,
        sourceKind: 'epub',
        locator,
        rects: [],
        color: '#ff6666',
        category: 'misc',
        noteType: 'reading-mark',
        reviewStatus: 'reading'
      })
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      setSaveState(err.error || 'Reading mark could not be saved', 'error');
      return;
    }
    const result = await response.json().catch(() => ({}));
    if (result.annotation) {
      epubAnnotations.push(result.annotation);
      for (const content of view.renderer?.getContents?.() || []) {
        renderEpubAnnotations(content.doc, content.index);
      }
    }
    pod?.querySelector('.read-aloud-caption')?.classList.add('is-marked');
    window.dispatchEvent(new CustomEvent('seshat:annotations-changed', { detail: { referenceId } }));
    setSaveState('reading mark saved · marked in red');
  };
  const annotationsChanged = async (event: Event) => {
    if ((event as CustomEvent).detail?.referenceId !== referenceId) return;
    const response = await fetch(`/api/library/${referenceId}/annotations`);
    if (!response.ok) return;
    epubAnnotations = ((await response.json()).annotations || []).filter((item: Annotation) =>
      item.sourceKind === 'epub' || item.sourceKind === 'markdown' || Boolean(item.quote && (!item.rects || item.rects.length === 0))
    );
    for (const content of view.renderer?.getContents?.() || []) {
      renderEpubAnnotations(content.doc, content.index);
    }
  };
  const shiftReaderSection = (event: Event) => {
    const detail = (event as CustomEvent<ReaderSectionShiftDetail>).detail; if (!detail || !sectionRanges.length) return;
    const current = sectionRanges.findIndex((item) => Number.isFinite(detail.currentOffset) && Number(detail.currentOffset) >= item.start && Number(detail.currentOffset) <= item.end);
    const fallback = Math.max(0, sectionRanges.findIndex((item) => item.index === currentSectionIndex)); const target = sectionRanges[Math.max(0, Math.min(sectionRanges.length - 1, (current >= 0 ? current : fallback) + Math.sign(detail.delta)))];
    if (target) detail.targetOffset = target.start;
  };
  const readerCommand = (event: Event) => {
    const command = (event as CustomEvent<ReaderCommandDetail>).detail?.command;
    if(command==='search')pod?.dispatchEvent(new CustomEvent('seshat:reader-search-open'));
    else if (command === 'toggle-toc') tocButton.click(); else if (command === 'previous-page') previous.click(); else if (command === 'next-page') next.click();
    else if (command === 'previous-section' || command === 'next-section') {
      const sections = view.book?.sections || []; const direction = command === 'previous-section' ? -1 : 1;
      let target = currentSectionIndex + direction;
      while (target >= 0 && target < sections.length && sections[target]?.linear === 'no') target += direction;
      if (target >= 0 && target < sections.length) void view.goTo(target);
    }
    else if (command === 'font-smaller') smaller.click(); else if (command === 'font-reset') { preferences.fontScale = 1; applyFont(); save(); emitControls(); }
    else if (command === 'font-larger') larger.click(); else if (command === 'toggle-flow') { preferences.flow = preferences.flow === 'paginated' ? 'scrolled' : 'paginated'; applyFlow(); save(); emitControls(); }
  };
  pod?.addEventListener('seshat:reader-source', provideReaderSource);
  pod?.addEventListener('seshat:epub-reader-locate', locateReaderText);
  pod?.addEventListener('seshat:epub-reader-word', handleReaderWord);
  pod?.addEventListener('seshat:epub-reader-clear', clearReaderText);
  pod?.addEventListener('seshat:reader-section-shift', shiftReaderSection);
  pod?.addEventListener('seshat:reader-command', readerCommand);
  pod?.addEventListener('seshat:reader-search',handleReaderSearch);
  pod?.addEventListener('seshat:reader-request-mark', handleRequestMark);
  window.addEventListener('seshat:annotations-changed', annotationsChanged);

  const applyFont = () => {
    scale.textContent = `${Math.round(preferences.fontScale * 100)}%`;
    for (const content of view.renderer?.getContents?.() || []) {
      content.doc.documentElement.style.fontSize = `${preferences.fontScale * 100}%`;
    }
  };
  const applyAppearance = (doc: Document) => {
    let style = doc.getElementById('seshat-epub-theme') as HTMLStyleElement | null;
    if (!style) { style = doc.createElement('style'); style.id = 'seshat-epub-theme'; (doc.head || doc.documentElement).appendChild(style); }
    const appearance = epubDocumentAppearance(inverted);
    style.textContent = `${epubDocumentThemeCss(inverted)}[data-seshat-read-aloud]{position:relative!important}[data-seshat-read-aloud]::before{content:""!important;position:absolute!important;inset-inline-start:-8px!important;left:-8px!important;top:.38em!important;bottom:.28em!important;width:1.5px!important;border-radius:1px!important;background:color-mix(in srgb,#b07a3c 45%,transparent)!important;pointer-events:none!important;z-index:1!important}[data-seshat-search-active]{outline:2px solid #b07a3c!important;outline-offset:4px!important;background:color-mix(in srgb,#b07a3c 15%,transparent)!important}#seshat-word-dot,.seshat-word-dot{position:fixed!important;width:7px!important;height:7px!important;border-radius:50%!important;background-color:#818cf8!important;opacity:.8!important;box-shadow:0 0 3px rgba(129,140,248,.8),0 0 1px rgba(0,0,0,.35)!important;pointer-events:none!important;z-index:2147483646!important;transform:translate(-50%,-50%)!important;transition:left 70ms linear,top 70ms linear!important}.seshat-play-from-tooltip{position:fixed;z-index:2147483647;min-height:30px;padding:0 10px;border:1px solid #b07a3c;border-radius:5px;color:#17231d;background:#f1efe6;font:10px ui-monospace,monospace;box-shadow:0 7px 22px rgba(0,0,0,.24);cursor:pointer}.seshat-annotation-palette{position:fixed;z-index:2147483647;display:flex;gap:3px;padding:5px;border:1px solid #17231d;background:#e9e6dc;box-shadow:5px 8px 24px rgba(23,35,29,.32)}.seshat-annotation-palette button{position:relative;width:31px;height:31px;display:grid;place-items:center;padding:0;border:0;background:transparent;cursor:pointer}.seshat-annotation-palette button:hover{outline:1px solid #17231d}.seshat-annotation-palette i{width:17px;height:17px;border-radius:50%}.seshat-annotation-palette small{position:absolute;right:1px;bottom:0;color:#59645e;font:7px ui-monospace,monospace}.seshat-annotation-palette .seshat-annotation-comment{margin-left:3px;border-left:1px solid #9b9b92;color:#315d48;font:700 11px ui-monospace,monospace}`;
    doc.documentElement.style.backgroundColor = appearance.background;
    if (doc.body) { doc.body.style.backgroundColor = appearance.background; doc.body.style.color = appearance.foreground; }
  };
  const applyFlow = () => {
    flow.value = preferences.flow;
    view.renderer?.setAttribute('flow', preferences.flow);
    emitControls();
  };
  const writeReadingState = (keepalive = false) => {
    readingLocation = updateReadingLocation(readingLocation, { format:'epub',cfi: lastLocation, fraction: lastFraction, sectionIndex: currentSectionIndex });
    return fetch(`/api/library/${referenceId}/reading-state`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ location: readingLocation, preferences }), keepalive,
      ...(keepalive ? {} : { signal: controller.signal }),
    }).catch(() => undefined);
  };
  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      void writeReadingState();
    }, 650);
  };
  const renderToc = (items: TocItem[], container: HTMLElement) => {
    for (const item of items) {
      const row = document.createElement('div'); row.className = 'epub-toc-item';
      const button = document.createElement('button'); button.type = 'button'; button.textContent = item.label || 'Untitled section';
      button.disabled = !item.href;
      button.addEventListener('click', () => {
        if (item.href) void view.goTo(item.href);
        if (window.innerWidth < 720) sidebar.hidden = true;
      });
      row.appendChild(button);
      if (item.subitems?.length) { const nested = document.createElement('div'); nested.className = 'epub-toc-nested'; renderToc(item.subitems, nested); row.appendChild(nested); }
      container.appendChild(row);
    }
  };

  tocButton.addEventListener('click', () => { sidebar.hidden = !sidebar.hidden; shell.classList.toggle('toc-open', !sidebar.hidden); });
  previous.addEventListener('click', () => void view.prev());
  next.addEventListener('click', () => void view.next());
  flow.addEventListener('change', () => { preferences.flow = flow.value === 'scrolled' ? 'scrolled' : 'paginated'; applyFlow(); save(); });
  smaller.addEventListener('click', () => { preferences.fontScale = clampScale(preferences.fontScale - .1); applyFont(); save(); emitControls(); });
  larger.addEventListener('click', () => { preferences.fontScale = clampScale(preferences.fontScale + .1); applyFont(); save(); emitControls(); });
  const readerKeyboard = (event: KeyboardEvent) => {
    if ((event.target as HTMLElement | null)?.matches?.('input,textarea,select,[contenteditable="true"]')) return;
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='f'){event.preventDefault();event.stopPropagation();pod?.dispatchEvent(new CustomEvent('seshat:reader-search-open'));return;}
    const sourceDoc=(event.target as HTMLElement|null)?.ownerDocument||(event.currentTarget as Document|null);
    const palette=sourceDoc?.querySelector?.<HTMLElement>('.seshat-annotation-palette');
    if(palette){const key=event.key.toLowerCase();const annotationKey=/^[1-8]$/.test(key)||key==='m'?key:'';if(annotationKey){event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();palette.querySelector<HTMLButtonElement>(`[data-annotation-key="${annotationKey}"]`)?.click();return;}}
    if(event.defaultPrevented)return;
    if (!event.metaKey && !event.ctrlKey && !event.altKey) {
      if (event.key === 'r') { event.preventDefault(); pod?.dispatchEvent(new CustomEvent('seshat:reader-command', { detail: { command: 'read' } })); return; }
      if (event.key === 'R') { event.preventDefault(); pod?.dispatchEvent(new CustomEvent('seshat:reader-command', { detail: { command: 'read-settings' } })); return; }
      if (event.key.toLowerCase() === 'm') { event.preventDefault(); pod?.dispatchEvent(new CustomEvent('seshat:reader-command', { cancelable: true, detail: { command: 'mark' } })); return; }
    }
    if (event.key === 'ArrowLeft') { event.preventDefault(); void view.prev(); }
    if (event.key === 'ArrowRight') { event.preventDefault(); void view.next(); }
    if (event.key === '0') { event.preventDefault(); void view.goTo(0); }
    if (event.key === 'G') { event.preventDefault(); void view.goTo({ fraction: 1 }); }
  };
  const handleLoad = (event: Event) => {
    applyFont();
    lastNavigatedPage = -1;
    const doc = (event as CustomEvent<{ doc?: Document }>).detail?.doc;
    const index = Number((event as CustomEvent<{ index?: number }>).detail?.index);
    if (doc) {
      applyAppearance(doc);
      if (Number.isFinite(index)) contentIndexes.set(doc, index);
      if (!contentDocuments.has(doc)) {
        contentDocuments.add(doc);
        doc.addEventListener('keydown', readerKeyboard);
        doc.addEventListener('pointerdown', contentPointerDown);
        doc.addEventListener('pointerup', contentPointerUp);
        doc.addEventListener('mouseup', contentPointerUp);
        doc.addEventListener('touchend', contentPointerUp);
        let selTimer = 0;
        doc.addEventListener('selectionchange', () => {
          window.clearTimeout(selTimer);
          selTimer = window.setTimeout(() => {
            const sel = doc.defaultView?.getSelection();
            if (sel && !sel.isCollapsed && sel.toString().trim()) {
              showEpubAnnotationPalette(doc);
            }
          }, 150);
        });
      }
      renderEpubAnnotations(doc, Number.isFinite(index) ? index : undefined);
      if (pendingLocation && (!Number.isFinite(index) || index === pendingLocation.index)) markReading(doc, pendingLocation.text);
      if (pendingSearch && (!Number.isFinite(index) || index === pendingSearch.sectionIndex)) markSearch(doc, pendingSearch.query);
    }
  };
  view.addEventListener('load', handleLoad);
  view.addEventListener('relocate', ((event: CustomEvent<RelocateDetail>) => {
    const detail = event.detail || {};
    if (Number.isFinite(detail.index)) currentSectionIndex = Number(detail.index);
    if (Number.isFinite(detail.fraction)) lastFraction = Math.max(0,Math.min(1,Number(detail.fraction)));
    lastLocation = detail.cfi || lastLocation;
    const percentage = Number.isFinite(detail.fraction) ? `${Math.round((detail.fraction || 0) * 100)}%` : '';
    currentChapter = detail.tocItem?.label || currentChapter; progress.textContent = [currentChapter === 'cap' ? '' : currentChapter, percentage].filter(Boolean).join(' · ') || 'Reading'; emitControls();
    save();
  }) as EventListener);
  view.addEventListener('keydown', readerKeyboard);
  const invert = (event: Event) => { inverted = Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active); shell.classList.toggle('is-inverted',inverted); contentDocuments.forEach(applyAppearance); };
  const reset = () => { preferences.fontScale = 1; applyFont(); save(); };
  pod?.addEventListener('seshat:doc-toggle-invert', invert);
  pod?.addEventListener('seshat:pdf-zoom-reset', reset);

  const handleNavigateToAnnotation = async (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.referenceId && detail.referenceId !== referenceId) return;
    const ann = detail?.annotation;
    if (!ann) return;
    let targetSection = -1;
    const secMatch = ann.locator?.match(/epub-section:(\d+)/);
    if (secMatch) {
      targetSection = parseInt(secMatch[1], 10);
    } else if (ann.locator?.includes('epubcfi')) {
      const spineMatch = ann.locator.match(/\/6\/(\d+)!/);
      if (spineMatch) targetSection = Math.max(0, Math.floor(parseInt(spineMatch[1], 10) / 2) - 1);
    }
    if (targetSection < 0 && ann.quote) {
      try {
        const fullSource = await loadReaderText();
        const normQuote = ann.quote.trim().toLowerCase();
        const match = sectionRanges.find((sec) => {
          const secText = fullSource.slice(sec.start, sec.end).toLowerCase();
          return secText.includes(normQuote);
        });
        if (match) targetSection = match.index;
      } catch {}
    }
    if (targetSection >= 0) {
      await view.goTo(targetSection);
      let attempts = 0;
      const tryScroll = () => {
        const contents = view.renderer?.getContents?.();
        const content = contents?.find((c: any) => c.index === targetSection) || contents?.[0];
        if (content?.doc && ann.quote) {
          const range = textRangeForQuote(content.doc, ann.quote, ann.startOffset);
          if (range) {
            const el = (range.startContainer.nodeType === Node.ELEMENT_NODE
              ? range.startContainer as HTMLElement
              : range.startContainer.parentElement);
            if (el) {
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
              return;
            }
          }
        }
        if (++attempts < 8) {
          window.setTimeout(tryScroll, 120);
        }
      };
      window.requestAnimationFrame(tryScroll);
    }
  };
  window.addEventListener('seshat:navigate-to-annotation', handleNavigateToAnnotation);

  try {
    setSaveState('opening EPUB…', 'saving');
    const [stateResponse, originalResponse, annotationResponse] = await Promise.all([
      fetch(`/api/library/${referenceId}/reading-state`, { signal: controller.signal }),
      fetch(`/api/library/${referenceId}/original`, { signal: controller.signal }),
      fetch(`/api/library/${referenceId}/annotations`, { signal: controller.signal }),
    ]);
    if (!originalResponse.ok) throw new Error('The EPUB original is not available.');
    const state = stateResponse.ok ? await stateResponse.json() as { location?: ReadingLocation; preferences?: Partial<ReadingPreferences> } : {};
    if (annotationResponse.ok) epubAnnotations = ((await annotationResponse.json()).annotations || []).filter((item: Annotation) =>
      item.sourceKind === 'epub' || item.sourceKind === 'markdown' || Boolean(item.quote && (!item.rects || item.rects.length === 0))
    );
    readingLocation=state.location||{};lastLocation = String(readingLocation.cfi || '');lastFraction=Math.max(0,Math.min(1,Number(readingLocation.fraction||readingLocation.progress||0)));
    currentSectionIndex=Math.max(0,Math.floor(Number(readingLocation.sectionIndex||0)));
    preferences = {
      flow: state.preferences?.flow === 'scrolled' ? 'scrolled' : 'paginated',
      fontScale: clampScale(state.preferences?.fontScale),
    };
    const blob = await originalResponse.blob();
    await view.open(new File([blob], `${title.replace(/[\\/:*?"<>|]/g, ' ')}.epub`, { type: 'application/epub+zip' }));
    signalBookReady();
    if (disposed) return () => undefined;
    renderToc(view.book?.toc || [], sidebar);
    applyFlow(); applyFont();
    await view.init({ lastLocation: lastLocation || undefined, showTextStart: !lastLocation });
    view.focus();
    setSaveState('EPUB ready');
    window.setTimeout(() => setSaveState('ready'), 1200);
  } catch (error) {
    signalBookReady();
    if (!disposed && (error as Error).name !== 'AbortError') {
      readingSurface.textContent = error instanceof Error ? error.message : 'EPUB reader unavailable.';
      setSaveState('EPUB reader unavailable', 'error');
    }
  }

  return () => {
    disposed = true; window.clearTimeout(saveTimer);if(lastLocation)void writeReadingState(true);controller.abort();
    pod?.removeEventListener('seshat:doc-toggle-invert', invert);
    pod?.removeEventListener('seshat:pdf-zoom-reset', reset);
    pod?.removeEventListener('seshat:reader-source', provideReaderSource);
    pod?.removeEventListener('seshat:epub-reader-locate', locateReaderText);
    pod?.removeEventListener('seshat:epub-reader-word', handleReaderWord);
    pod?.removeEventListener('seshat:epub-reader-clear', clearReaderText);
    pod?.removeEventListener('seshat:reader-section-shift', shiftReaderSection);
    pod?.removeEventListener('seshat:reader-command', readerCommand);
    pod?.removeEventListener('seshat:reader-search',handleReaderSearch);
    pod?.removeEventListener('seshat:reader-request-mark', handleRequestMark);
    window.removeEventListener('seshat:annotations-changed', annotationsChanged);
    window.removeEventListener('seshat:navigate-to-annotation', handleNavigateToAnnotation);
    view.removeEventListener('load', handleLoad); view.removeEventListener('keydown', readerKeyboard);
    clearAnnotationPalettes(); contentDocuments.forEach((doc) => { doc.removeEventListener('keydown', readerKeyboard); doc.removeEventListener('pointerdown', contentPointerDown); doc.removeEventListener('pointerup', contentPointerUp); doc.removeEventListener('mouseup', contentPointerUp); doc.removeEventListener('touchend', contentPointerUp); }); contentDocuments.clear();
    view.close();
  };
}
