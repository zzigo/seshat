import type { GhostSearchHit, GhostSearchResponse, GhostSearchStatus } from './ghost-search';

export interface GhostPodReferenceMatch {
  id: string;
  title: string;
  citeKey: string;
}

export interface MountGhostSearchPodOptions {
  element: HTMLElement;
  getActiveLibraryId: () => string | null;
  findLocalMatch: (hit: GhostSearchHit) => GhostPodReferenceMatch | null;
  onOpenReference?: (referenceId: string) => void;
  onStubCreated?: (reference: any) => void;
  addMobileCloseButton?: (header: HTMLElement) => void;
}

type ViewMode = 'gallery' | 'list';
type SortMode = 'relevance' | 'year-desc' | 'year-asc' | 'popularity' | 'size-desc' | 'title-asc';
const VIEW_STORAGE_KEY = 'seshat.ghost.view.v1';
const SORT_STORAGE_KEY = 'seshat.ghost.sort.v1';
const SORT_MODES: Array<{ id: SortMode; label: string; title: string }> = [
  { id: 'relevance', label: '↕ Relevance', title: 'Sort order: Relevance (click to cycle)' },
  { id: 'year-desc', label: '↕ Year ↓', title: 'Sort order: Newest publication year first (click to cycle)' },
  { id: 'year-asc', label: '↕ Year ↑', title: 'Sort order: Oldest publication year first (click to cycle)' },
  { id: 'popularity', label: '↕ Popularity', title: 'Sort order: Most editions / mirrors & availability (click to cycle)' },
  { id: 'size-desc', label: '↕ Size ↓', title: 'Sort order: Largest file size first (click to cycle)' },
  { id: 'title-asc', label: '↕ Title A–Z', title: 'Sort order: Title A–Z (click to cycle)' },
];

const parseHitYear = (year: string): number | null => {
  const m = String(year || '').match(/\b(1[4-9]\d{2}|20[0-3]\d)\b/);
  return m ? Number(m[1]) : null;
};

const COVER_PALETTES = [
  { bg: '#2c3e50', fg: '#f4efe6', accent: '#c9a66b' },
  { bg: '#5a2a27', fg: '#f6efe8', accent: '#d9b08c' },
  { bg: '#264236', fg: '#eef3ee', accent: '#b7c9a8' },
  { bg: '#3e3347', fg: '#f2edf6', accent: '#cbb8d9' },
  { bg: '#4a3d28', fg: '#f6f1e6', accent: '#d8be8a' },
  { bg: '#243b4a', fg: '#edf4f7', accent: '#9bc1d1' },
  { bg: '#3d3a36', fg: '#f2efe9', accent: '#c7beb0' },
];

const paletteForTitle = (title: string) => {
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) hash = ((hash << 5) - hash + title.charCodeAt(i)) | 0;
  return COVER_PALETTES[Math.abs(hash) % COVER_PALETTES.length];
};

const coverKeyForHit = (hit: GhostSearchHit): string => {
  const title = hit.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 120);
  const author = hit.author.split(/[;,]/)[0]?.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60) || '';
  return `${title}|${author}`;
};

const formatBytes = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(2)} GB`;
};

const copyText = async (value: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = value;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
};

export const mountGhostSearchPod = (options: MountGhostSearchPodOptions): void => {
  const { element, getActiveLibraryId, findLocalMatch, onOpenReference, onStubCreated, addMobileCloseButton } = options;
  element.classList.remove('future-tool-pod');
  element.classList.add('ghost-search-pod');

  const header = document.createElement('header');
  header.className = 'ghost-pod-header';

  const titleRow = document.createElement('div');
  titleRow.className = 'ghost-pod-title-row';

  const titleWrap = document.createElement('div');
  const titleH2 = document.createElement('h2');
  titleH2.textContent = 'Ghost Libraries';
  const subtitle = document.createElement('p');
  subtitle.className = 'ghost-pod-subtitle';
  subtitle.textContent = 'Offline Swarmholler index · torrents open on your local client only';
  titleWrap.append(titleH2, subtitle);

  const badge = document.createElement('span');
  badge.className = 'ghost-pod-badge is-checking';
  badge.textContent = 'checking…';

  titleRow.append(titleWrap, badge);
  header.append(titleRow);
  addMobileCloseButton?.(header);

  const form = document.createElement('form');
  form.className = 'ghost-pod-form';

  const primaryRow = document.createElement('div');
  primaryRow.className = 'ghost-pod-row';

  const queryInput = document.createElement('input');
  queryInput.type = 'search';
  queryInput.name = 'q';
  queryInput.placeholder = 'Search title, author, DOI or 32-char MD5…';
  queryInput.autocomplete = 'off';

  const catalogSelect = document.createElement('select');
  catalogSelect.name = 'catalog';
  catalogSelect.setAttribute('aria-label', 'Catalog');
  const defaultOpt = document.createElement('option');
  defaultOpt.value = 'all';
  defaultOpt.textContent = 'All catalogs';
  catalogSelect.append(defaultOpt);

  const searchButton = document.createElement('button');
  searchButton.type = 'submit';
  searchButton.className = 'ghost-pod-submit';
  searchButton.textContent = 'Search';

  primaryRow.append(queryInput, catalogSelect, searchButton);

  const filtersRow = document.createElement('div');
  filtersRow.className = 'ghost-pod-filters';

  const titleInput = document.createElement('input');
  titleInput.type = 'search';
  titleInput.name = 'title';
  titleInput.placeholder = 'Title filter (optional)';
  titleInput.autocomplete = 'off';

  const authorInput = document.createElement('input');
  authorInput.type = 'search';
  authorInput.name = 'author';
  authorInput.placeholder = 'Author filter (optional)';
  authorInput.autocomplete = 'off';

  const magnetsOnlyLabel = document.createElement('label');
  magnetsOnlyLabel.style.display = 'inline-flex';
  magnetsOnlyLabel.style.alignItems = 'center';
  magnetsOnlyLabel.style.gap = '5px';
  magnetsOnlyLabel.style.fontSize = '11px';
  magnetsOnlyLabel.style.color = 'var(--muted)';
  magnetsOnlyLabel.style.cursor = 'pointer';
  const magnetsOnlyInput = document.createElement('input');
  magnetsOnlyInput.type = 'checkbox';
  magnetsOnlyInput.checked = true;
  magnetsOnlyLabel.append(magnetsOnlyInput, document.createTextNode('Only with Magnet / Link'));

  filtersRow.append(titleInput, authorInput, magnetsOnlyLabel);
  form.append(primaryRow, filtersRow);
  header.append(form);

  const statusBar = document.createElement('div');
  statusBar.className = 'ghost-pod-status';
  const statusText = document.createElement('span');
  statusText.textContent = 'Ready · query local Swarmholler catalog';

  const controlsRight = document.createElement('div');
  controlsRight.className = 'ghost-pod-controls';

  const sortBtn = document.createElement('button');
  sortBtn.type = 'button';
  sortBtn.className = 'ghost-sort-btn';

  const viewToggle = document.createElement('div');
  viewToggle.className = 'ghost-view-toggle';
  viewToggle.setAttribute('role', 'group');
  viewToggle.setAttribute('aria-label', 'Results layout');

  const galleryBtn = document.createElement('button');
  galleryBtn.type = 'button';
  galleryBtn.textContent = 'Gallery';
  galleryBtn.dataset.viewMode = 'gallery';

  const listBtn = document.createElement('button');
  listBtn.type = 'button';
  listBtn.textContent = 'List';
  listBtn.dataset.viewMode = 'list';

  viewToggle.append(galleryBtn, listBtn);

  const pager = document.createElement('div');
  pager.className = 'ghost-pod-pager';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.textContent = 'Prev';
  prevBtn.disabled = true;
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.textContent = 'Next';
  nextBtn.disabled = true;
  pager.append(prevBtn, nextBtn);

  controlsRight.append(sortBtn, viewToggle, pager);
  statusBar.append(statusText, controlsRight);

  const resultsEl = document.createElement('div');
  resultsEl.className = 'ghost-pod-results';

  element.replaceChildren(header, statusBar, resultsEl);

  let viewMode: ViewMode = window.localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'gallery';
  const savedSort = window.localStorage.getItem(SORT_STORAGE_KEY) as SortMode | null;
  let sortMode: SortMode = SORT_MODES.some((m) => m.id === savedSort) ? savedSort! : 'relevance';
  const syncSortButton = () => {
    const meta = SORT_MODES.find((m) => m.id === sortMode) || SORT_MODES[0];
    sortBtn.textContent = meta.label;
    sortBtn.title = meta.title;
    sortBtn.setAttribute('aria-label', meta.title);
    sortBtn.classList.toggle('is-active', sortMode !== 'relevance');
  };
  syncSortButton();
  let currentOffset = 0;
  let lastResponse: GhostSearchResponse | null = null;
  let activeController: AbortController | null = null;
  let coverObserver: IntersectionObserver | null = null;

  // Deduplicate cover lookups across editions and view switches, with gentle concurrency limit.
  const coverCache = new Map<string, Promise<string | null>>();
  let inFlightCovers = 0;
  const coverQueue: Array<() => void> = [];
  const runCoverSlot = <T>(task: () => Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    const start = () => {
      inFlightCovers += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          inFlightCovers -= 1;
          coverQueue.shift()?.();
        });
    };
    if (inFlightCovers < 4) start();
    else coverQueue.push(start);
  });

  const resolveCoverUrl = (hit: GhostSearchHit): Promise<string | null> => {
    const key = coverKeyForHit(hit);
    const existing = coverCache.get(key);
    if (existing) return existing;
    const pending = runCoverSlot(async () => {
      const params = new URLSearchParams({ title: hit.title });
      if (hit.author) params.set('author', hit.author);
      if (hit.year) params.set('year', hit.year);
      try {
        const res = await fetch(`/api/ghost-search/cover?${params.toString()}`);
        if (!res.ok) return null;
        const data = await res.json().catch(() => null) as { url?: string | null } | null;
        return data?.url || null;
      } catch {
        return null;
      }
    });
    coverCache.set(key, pending);
    return pending;
  };

  const syncViewButtons = () => {
    galleryBtn.classList.toggle('is-active', viewMode === 'gallery');
    listBtn.classList.toggle('is-active', viewMode === 'list');
    galleryBtn.setAttribute('aria-pressed', String(viewMode === 'gallery'));
    listBtn.setAttribute('aria-pressed', String(viewMode === 'list'));
  };
  syncViewButtons();

  const setStatus = (message: string, isError = false) => {
    statusText.textContent = message;
    statusText.classList.toggle('is-error', isError);
  };

  const renderEmpty = (message: string) => {
    coverObserver?.disconnect();
    resultsEl.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'ghost-pod-empty';
    empty.textContent = message;
    resultsEl.append(empty);
  };

  const downloadManifest = async (hit: GhostSearchHit, button: HTMLButtonElement) => {
    const previous = button.textContent || '.torrent';
    button.disabled = true;
    button.textContent = 'fetching…';
    try {
      const response = await fetch('/api/ghost-search/manifest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ md5: hit.md5, id: hit.downloadId || hit.sourceId }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error || 'Manifest unavailable');
      }
      const blob = await response.blob();
      const disposition = response.headers.get('content-disposition') || '';
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] || `${hit.md5 || 'release'}.torrent`;
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      button.textContent = 'saved .torrent';
      window.setTimeout(() => { button.textContent = previous; button.disabled = false; }, 1600);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not fetch .torrent', true);
      button.textContent = previous;
      button.disabled = false;
    }
  };

  const createStub = async (hit: GhostSearchHit, button: HTMLButtonElement) => {
    button.disabled = true;
    button.textContent = 'adding…';
    try {
      const response = await fetch('/api/ghost-search/stub', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hit, libraryId: getActiveLibraryId() || undefined }),
      });
      const payload = await response.json().catch(() => ({})) as { reference?: any; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Could not add citation stub');
      button.textContent = 'Added';
      button.classList.add('is-done');
      if (payload.reference) onStubCreated?.(payload.reference);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not add citation stub', true);
      button.disabled = false;
      button.textContent = 'Add stub';
    }
  };

  const buildActionButtons = (hit: GhostSearchHit, localMatch: GhostPodReferenceMatch | null, compact: boolean): HTMLElement => {
    const actions = document.createElement('div');
    actions.className = 'ghost-hit-actions';

    // Primary single-file download: Anna's Archive page by exact MD5 (avoids downloading 40+ GB full torrent packs!)
    if (hit.md5) {
      const getBook = document.createElement('a');
      getBook.className = 'ghost-action-btn is-primary';
      getBook.href = `https://annas-archive.li/md5/${encodeURIComponent(hit.md5)}`;
      getBook.target = '_blank';
      getBook.rel = 'noopener noreferrer';
      getBook.textContent = compact ? 'Get book' : 'Get single file (Anna’s)';
      getBook.title = `Opens single-file download page for MD5 ${hit.md5}`;
      actions.append(getBook);
    }

    const externalUrl = hit.url || (hit.doi ? `https://doi.org/${encodeURIComponent(hit.doi)}` : '');
    if (externalUrl) {
      const openLink = document.createElement('a');
      openLink.className = `ghost-action-btn${!hit.md5 ? ' is-primary' : ''}`;
      openLink.href = externalUrl;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.textContent = hit.catalog === 'gutenberg' ? 'Gutenberg' : (hit.url ? (compact ? 'Open' : 'Open source') : 'DOI');
      actions.append(openLink);
    }

    if (hit.magnetUri) {
      const packWarning = `⚠️ Full multi-file torrent pack (${hit.torrentName || '40+ GB'}). In your BitTorrent client, uncheck all files and select ONLY file ID ${hit.downloadId || hit.sourceId} (MD5 ${hit.md5}).`;
      const copyMagnet = document.createElement('button');
      copyMagnet.type = 'button';
      copyMagnet.className = 'ghost-action-btn';
      copyMagnet.textContent = compact ? 'Pack magnet' : 'Copy pack magnet (40+ GB)';
      copyMagnet.title = packWarning;
      copyMagnet.addEventListener('click', async () => {
        const ok = await copyText(hit.magnetUri!);
        copyMagnet.textContent = ok ? 'Copied!' : 'Failed';
        if (ok) setStatus(`Pack magnet copied — select ONLY file ${hit.downloadId || hit.sourceId} (${hit.md5.slice(0, 10)}…) in your client!`);
        window.setTimeout(() => { copyMagnet.textContent = compact ? 'Pack magnet' : 'Copy pack magnet (40+ GB)'; }, 1600);
      });
      actions.append(copyMagnet);
    }

    if (hit.md5) {
      const copyMd5 = document.createElement('button');
      copyMd5.type = 'button';
      copyMd5.className = 'ghost-action-btn';
      copyMd5.textContent = compact ? 'MD5' : 'Copy MD5';
      copyMd5.title = `Copy MD5 hash (${hit.md5})`;
      copyMd5.addEventListener('click', async () => {
        const ok = await copyText(hit.md5);
        copyMd5.textContent = ok ? 'Copied!' : 'Failed';
        window.setTimeout(() => { copyMd5.textContent = compact ? 'MD5' : 'Copy MD5'; }, 1200);
      });
      actions.append(copyMd5);
    }

    if (!localMatch) {
      const stubBtn = document.createElement('button');
      stubBtn.type = 'button';
      stubBtn.className = 'ghost-action-btn';
      stubBtn.textContent = compact ? '+ Stub' : 'Add stub';
      stubBtn.title = 'Create a metadata-only record in Seshat (attach file later)';
      stubBtn.addEventListener('click', () => void createStub(hit, stubBtn));
      actions.append(stubBtn);
    }

    return actions;
  };

  const attachCoverLoader = (coverFrame: HTMLElement, hit: GhostSearchHit) => {
    const loadCover = async () => {
      const url = await resolveCoverUrl(hit);
      if (!url || !coverFrame.isConnected) return;
      const img = document.createElement('img');
      img.className = 'ghost-cover-img';
      img.alt = hit.title;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('load', () => {
        if (img.naturalWidth < 12 || img.naturalHeight < 12) {
          img.remove();
          return;
        }
        img.classList.add('is-loaded');
        coverFrame.classList.add('has-cover');
      });
      img.addEventListener('error', () => img.remove());
      img.src = url;
      coverFrame.append(img);
    };

    if (coverObserver) {
      (coverFrame as any).__loadCover = loadCover;
      coverObserver.observe(coverFrame);
    } else {
      void loadCover();
    }
  };

  const renderGalleryCard = (hit: GhostSearchHit): HTMLElement => {
    const card = document.createElement('article');
    card.className = 'ghost-gallery-card';

    const localMatch = findLocalMatch(hit);
    const palette = paletteForTitle(hit.title);

    const coverFrame = document.createElement('div');
    coverFrame.className = 'ghost-cover-frame';
    coverFrame.style.setProperty('--cover-bg', palette.bg);
    coverFrame.style.setProperty('--cover-fg', palette.fg);
    coverFrame.style.setProperty('--cover-accent', palette.accent);

    const jacket = document.createElement('div');
    jacket.className = 'ghost-cover-jacket';
    const jacketTitle = document.createElement('span');
    jacketTitle.className = 'ghost-cover-jacket-title';
    jacketTitle.textContent = hit.title;
    const jacketAuthor = document.createElement('span');
    jacketAuthor.className = 'ghost-cover-jacket-author';
    jacketAuthor.textContent = hit.author || hit.year || 'Unknown author';
    jacket.append(jacketTitle, jacketAuthor);
    coverFrame.append(jacket);

    if (hit.format) {
      const fmtBadge = document.createElement('span');
      fmtBadge.className = 'ghost-cover-badge';
      fmtBadge.textContent = hit.format.toUpperCase();
      coverFrame.append(fmtBadge);
    }

    if (localMatch) {
      const inCat = document.createElement('button');
      inCat.type = 'button';
      inCat.className = 'ghost-cover-local';
      inCat.textContent = 'In catalog';
      inCat.title = `Open "${localMatch.title}" (@${localMatch.citeKey}) in Seshat`;
      inCat.addEventListener('click', () => onOpenReference?.(localMatch.id));
      coverFrame.append(inCat);
    }

    attachCoverLoader(coverFrame, hit);

    const body = document.createElement('div');
    body.className = 'ghost-gallery-body';

    const titleEl = document.createElement('h3');
    titleEl.className = 'ghost-gallery-title';
    titleEl.textContent = hit.title;
    titleEl.title = hit.title;

    const metaEl = document.createElement('div');
    metaEl.className = 'ghost-gallery-meta';
    metaEl.textContent = [hit.author, hit.year, hit.lang ? hit.lang.toUpperCase() : '', formatBytes(hit.filesize)].filter(Boolean).join(' · ');
    metaEl.title = metaEl.textContent;

    body.append(titleEl, metaEl, buildActionButtons(hit, localMatch, true));
    card.append(coverFrame, body);
    return card;
  };

  const renderListCard = (hit: GhostSearchHit): HTMLElement => {
    const card = document.createElement('article');
    card.className = 'ghost-hit';

    const top = document.createElement('div');
    top.className = 'ghost-hit-head';

    const heading = document.createElement('h3');
    heading.className = 'ghost-hit-title';
    heading.textContent = hit.title;

    const pills = document.createElement('div');
    pills.className = 'ghost-hit-pills';

    if (hit.format) {
      const fmt = document.createElement('span');
      fmt.className = 'ghost-pill ghost-pill-format';
      fmt.textContent = hit.format.toUpperCase();
      pills.append(fmt);
    }
    if (hit.catalog) {
      const cat = document.createElement('span');
      cat.className = 'ghost-pill';
      cat.textContent = hit.catalog;
      pills.append(cat);
    }

    const localMatch = findLocalMatch(hit);
    if (localMatch) {
      const inCat = document.createElement('button');
      inCat.type = 'button';
      inCat.className = 'ghost-pill ghost-pill-local';
      inCat.textContent = `In catalog · @${localMatch.citeKey}`;
      inCat.title = `Open "${localMatch.title}" in Seshat`;
      inCat.addEventListener('click', () => onOpenReference?.(localMatch.id));
      pills.append(inCat);
    }

    top.append(heading, pills);
    card.append(top);

    const meta = document.createElement('div');
    meta.className = 'ghost-hit-meta';
    const metaParts = [
      hit.author,
      hit.year,
      hit.lang ? hit.lang.toUpperCase() : '',
      formatBytes(hit.filesize),
      hit.doi ? `DOI ${hit.doi}` : '',
      hit.md5 ? `MD5 ${hit.md5.slice(0, 10)}…` : '',
    ].filter(Boolean);
    meta.textContent = metaParts.join(' · ');
    card.append(meta);

    if (hit.torrentName) {
      const releaseLine = document.createElement('div');
      releaseLine.className = 'ghost-hit-release';
      releaseLine.textContent = `Release: ${hit.torrentName}`;
      card.append(releaseLine);
    }

    card.append(buildActionButtons(hit, localMatch, false));
    return card;
  };

  const sortHits = (hits: GhostSearchHit[]): GhostSearchHit[] => {
    if (sortMode === 'relevance') return hits;
    const list = [...hits];
    if (sortMode === 'year-desc') {
      return list.sort((a, b) => {
        const ya = parseHitYear(a.year); const yb = parseHitYear(b.year);
        if (ya === null && yb === null) return 0;
        if (ya === null) return 1;
        if (yb === null) return -1;
        return yb - ya;
      });
    }
    if (sortMode === 'year-asc') {
      return list.sort((a, b) => {
        const ya = parseHitYear(a.year); const yb = parseHitYear(b.year);
        if (ya === null && yb === null) return 0;
        if (ya === null) return 1;
        if (yb === null) return -1;
        return ya - yb;
      });
    }
    if (sortMode === 'size-desc') {
      return list.sort((a, b) => (Number(b.filesize || 0) - Number(a.filesize || 0)));
    }
    if (sortMode === 'title-asc') {
      return list.sort((a, b) => a.title.localeCompare(b.title));
    }
    // popularity: count edition/mirror frequency by normalized title+author + availability signals
    const editionCounts = new Map<string, number>();
    for (const h of list) {
      const k = coverKeyForHit(h);
      editionCounts.set(k, (editionCounts.get(k) || 0) + 1);
    }
    const popScore = (h: GhostSearchHit) => {
      const copies = editionCounts.get(coverKeyForHit(h)) || 1;
      return copies * 10 + (h.md5 ? 3 : 0) + (h.magnetUri ? 2 : 0) + (h.doi ? 2 : 0) + (h.filesize > 0 ? 1 : 0);
    };
    return list.sort((a, b) => popScore(b) - popScore(a));
  };

  const renderResults = (data: GhostSearchResponse) => {
    lastResponse = data;
    coverObserver?.disconnect();
    resultsEl.replaceChildren();
    if (!data.hits.length) {
      renderEmpty('No matching records in the local Swarmholler index.');
      return;
    }

    const ordered = sortHits(data.hits);

    if (viewMode === 'gallery') {
      if (typeof IntersectionObserver !== 'undefined') {
        coverObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const target = entry.target as HTMLElement & { __loadCover?: () => void };
              coverObserver?.unobserve(target);
              target.__loadCover?.();
            }
          },
          { root: resultsEl, rootMargin: '140px' },
        );
      }
      const grid = document.createElement('div');
      grid.className = 'ghost-pod-gallery';
      for (const hit of ordered) grid.append(renderGalleryCard(hit));
      resultsEl.append(grid);
    } else {
      const list = document.createElement('div');
      list.className = 'ghost-pod-list';
      for (const hit of ordered) list.append(renderListCard(hit));
      resultsEl.append(list);
    }
  };

  const setViewMode = (mode: ViewMode) => {
    if (viewMode === mode) return;
    viewMode = mode;
    window.localStorage.setItem(VIEW_STORAGE_KEY, mode);
    syncViewButtons();
    if (lastResponse) renderResults(lastResponse);
  };

  sortBtn.addEventListener('click', () => {
    const idx = SORT_MODES.findIndex((m) => m.id === sortMode);
    sortMode = SORT_MODES[(idx + 1) % SORT_MODES.length].id;
    window.localStorage.setItem(SORT_STORAGE_KEY, sortMode);
    syncSortButton();
    if (lastResponse) renderResults(lastResponse);
  });

  galleryBtn.addEventListener('click', () => setViewMode('gallery'));
  listBtn.addEventListener('click', () => setViewMode('list'));

  const runSearch = async (offset = 0) => {
    const q = queryInput.value.trim();
    const title = titleInput.value.trim();
    const author = authorInput.value.trim();
    const catalog = catalogSelect.value || 'all';
    if (!q && !title && !author) {
      setStatus('Enter a query, title, author, DOI, or MD5.');
      return;
    }

    activeController?.abort();
    activeController = new AbortController();
    currentOffset = Math.max(0, offset);
    setStatus('Searching local Swarmholler index…');
    prevBtn.disabled = true;
    nextBtn.disabled = true;

    const params = new URLSearchParams({ catalog, offset: String(currentOffset) });
    if (magnetsOnlyInput.checked) params.set('magnetsOnly', '1');
    if (q) params.set('q', q);
    if (title) params.set('title', title);
    if (author) params.set('author', author);

    try {
      const response = await fetch(`/api/ghost-search/search?${params.toString()}`, {
        signal: activeController.signal,
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({})) as GhostSearchResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Ghost search failed');
      renderResults(data);
      const start = currentOffset + 1;
      const end = currentOffset + data.hits.length;
      setStatus(
        data.hits.length
          ? `Showing ${start}–${end}${data.hasMore ? '+' : ''} · catalog: ${data.catalog}`
          : `0 results · catalog: ${data.catalog}`,
      );
      prevBtn.disabled = currentOffset <= 0;
      nextBtn.disabled = !data.hasMore;
    } catch (error: any) {
      if (error?.name === 'AbortError') return;
      setStatus(error?.message || 'Ghost search failed', true);
      renderEmpty('Swarmholler could not answer the query. Check that the loopback service is running.');
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void runSearch(0);
  });
  prevBtn.addEventListener('click', () => void runSearch(Math.max(0, currentOffset - 40)));
  nextBtn.addEventListener('click', () => void runSearch(currentOffset + 40));

  const checkStatus = async () => {
    try {
      const response = await fetch('/api/ghost-search/status', { cache: 'no-store' });
      const status = await response.json().catch(() => ({})) as GhostSearchStatus;
      if (!response.ok || !status.available) {
        badge.className = 'ghost-pod-badge is-offline';
        badge.textContent = 'offline';
        setStatus(status.error || 'Swarmholler loopback service is offline.', true);
        return;
      }
      badge.className = 'ghost-pod-badge is-online';
      badge.textContent = 'online';
      catalogSelect.replaceChildren();
      for (const name of status.catalogs) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name === 'all' ? 'All catalogs' : name;
        catalogSelect.append(opt);
      }
      setStatus(`Connected · ${status.catalogs.filter((c) => c !== 'all').join(', ') || 'starter index'}`);
    } catch {
      badge.className = 'ghost-pod-badge is-offline';
      badge.textContent = 'offline';
      setStatus('Could not check Swarmholler status.', true);
    }
  };

  void checkStatus();
  queryInput.focus();
};
