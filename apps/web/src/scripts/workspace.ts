import { currentPhoneResourceProfile } from '../lib/client-resources';
import { adjacentPdfPage } from '../lib/pdf-navigation';
import { createDockview, type DockviewApi, type IContentRenderer, type ITabRenderer } from 'dockview-core';
import { createVirtualCatalogTable, sortCatalogRows, type CatalogSortState, type VirtualCatalogColumn, type VirtualCatalogTableHandle } from '../lib/catalog-table';
import { createCatalogGallery, type CatalogGalleryHandle } from '../lib/catalog-gallery';
import { BIBLATEX_ENTRY_TYPE_OPTIONS, BIBLATEX_ENTRY_TYPE_VALUES, BIBLATEX_FIELD_KEYS, BIBLATEX_FIELD_OPTIONS, CONTRIBUTOR_ROLES, biblatexEntryTypeFor, biblatexFieldsFor, contributorSummary, fixAllCapsCase, normalizeBibliographicType, normalizeContributor, normalizeContributors, normalizeSmartFolderFilters, parsePublicationYear, potentialDuplicateFingerprint, referenceMatchesSmartFolder, smartFolderHasFilters, type Contributor, type SmartFolderFilters } from '@seshat/core';
import { mountAnnotationWorkspace } from './annotations';
import { mountWorkspacesPanel, type SavedWorkspace } from '../lib/workspaces-manager';
import { mountPdfViewer, navigatePdfToPage } from './pdf-viewer';
import { mountEpubReader } from './epub-reader';
import { mountReaderPageInput } from '../lib/reader-page-input';
import { mountReaderSearch } from '../lib/reader-search';
import { openWasabiOrphanDialog } from '../lib/wasabi-orphan-ui';
import { mountHtmlReader } from './html-reader';
import { referenceFileType } from '../lib/reference-file';
import { belongsToLibraryBranch, collectLibraryBranchIds } from '../lib/library-scope';
import screenfull from 'screenfull';
import ForceGraph from 'force-graph';
import * as d3Force3d from 'd3-force-3d';
import { forceCollide, forceRadial, forceY } from 'd3-force-3d';
import { KOKORO_VOICES, narrationCharacterCount, normalizeReaderLanguage, readAloud } from './read-aloud';
import { chirpVoicesForLanguage } from '../lib/chirp';
import { plainInlineTitle, safeInlineTitleHtml, setInlineTitle } from '../lib/inline-title';
import { bibliographicVisualKind, bibliographicVisualLabel, referenceLinkState, referenceProcessKinds, referenceProcessLabel, referenceVisualKind } from '../lib/reference-visual';
import { buildCollectionDestinationTree, referenceIdsFromDragData, REFERENCE_MOVE_DRAG_MIME, REFERENCE_OPEN_DRAG_MIME, REFERENCE_SINGLE_DRAG_MIME } from '../lib/workspace-move';
import { buildInboxAudit, type InboxAuditKind } from '../lib/inbox-audit';
import { GRAPH_LAYOUT_DEFAULTS, citationHierarchyDepths, compactGraphAuthor, conceptKikiBoubaIndex, graphLabelCollisionRadius, graphLabelPlacement, wrapGraphLabel } from '../lib/graph-visual';
import { lastReadTimestamp, sortRecentlyRead } from '../lib/recently-read';
import { normalizeGraphKeyword, referencesSharingKeyword } from '../lib/graph-discovery';
import { catalogKeywordFacets, referenceMatchesCatalogFacet } from '../lib/keyword-facets';
import { mountGhostSearchPod } from '../lib/ghost-search-pod';
import { mountMaintainLibraryPod } from '../lib/maintain-library-pod';
import { classifyTagKind, type TagRule } from '../lib/library-maintenance';
import { mountCommandPalette, type CommandPaletteItem } from '../lib/command-palette';

const forceX=(d3Force3d as any).forceX as (x?:number|((node:any)=>number))=>any;

type ReferenceRow = {
  id: string; citeKey: string; type: string; title: string; contributors: Contributor[]; contributorsDisplay: string; year: number | string;
  isbn: string; language: string; tags: string; tagList: string[]; seshatTags?: string[]; ghostSearch?: { md5?: string; sourceId?: string; downloadId?: string; btih?: string; torrentName?: string } | null; keywords: string[]; abstract: string; format: string; fileType: string; filename: string;
  publisher: string; publisherPlace: string; url: string; dateAdded: string; lastReadAt: string;
  sourceProvider: string; zoteroMapped: boolean;
  bibliographicFields: Record<string,string>;
  sizeBytes: number;
  libraryIds: string[]; status: string; hasOriginal: boolean; hasStructure: boolean; hasText: boolean; hasOpenAlex:boolean; hasAnnotations:boolean; hasKokoroNarration: boolean; hasChirpNarration: boolean; needsOcr: boolean; access: 'owner' | 'viewer';
};
type LibraryNode = { id: string; name: string; description?: string; parentId?: string; itemCount: number; access: 'owner' | 'viewer'; sharedByEmail?: string };
type SmartFolderNode = { id: string; name: string; filters: SmartFolderFilters; createdAt: string; updatedAt: string };
type WorkspacePayload = { references: ReferenceRow[]; libraries: LibraryNode[]; smartFolders: SmartFolderNode[]; keywordStyles: Record<string,string>; tagRules?: Record<string, TagRule>; chirpEnabled:boolean; ghostSearchEnabled?:boolean };
type ShareTarget = { id: string; type: 'user' | 'group'; label: string; email?: string; emails?: string[]; memberCount?: number };
type ToolKind = 'analysis' | 'annotation' | 'agent' | 'graph' | 'search' | 'ghost' | 'maintain';
type Activity = {
  id: string;
  message: string;
  state: 'working' | 'complete' | 'error';
  referenceId?: string;
  mapReady?: boolean;
  channel?: 'process' | 'openalex' | 'graph';
  raw?: string;
  updatedAt: number;
};
type ContextMenuItem={label:string;shortcut?:string;danger?:boolean;disabled?:boolean;swatch?:string;checked?:boolean;children?:ContextMenuItem[];searchable?:boolean;searchPlaceholder?:string;searchText?:string;action?:()=>void|Promise<void>};
const PERSON_ROLE_LABELS:Partial<Record<Contributor['role'],string>>={author:'author',editor:'editor',translator:'translator',composer:'composer',performer:'performer',curator:'curator',producer:'producer',director:'director',conductor:'conductor',commentator:'commentator',annotator:'annotator',introduction:'introduction by',foreword:'foreword / prologue by',afterword:'afterword by',contributor:'other contributor'};

const STORAGE_KEY = 'seshat.workspace.layout.v1';
const TREE_STATE_KEY = 'seshat.workspace.tree.v1';
const TREE_ORDER_KEY = 'seshat.workspace.tree-order.v1';
const TREE_LAST_READ_KEY = 'seshat.workspace.last-read.v1';
const GRAPH_SIDEBAR_KEY = 'seshat.workspace.graph-sidebar.v1';
const KEYWORD_POD_HEIGHT_KEY = 'seshat.workspace.keyword-pod-height.v1';
const CONSOLE_HEIGHT_KEY = 'seshat.workspace.console-height.v1';
const readPayload = (): WorkspacePayload => JSON.parse(document.getElementById('seshat-workspace-data')?.textContent || '{"references":[],"libraries":[]}');
const normalize = (value: unknown) => String(value ?? '').trim().toLowerCase();
const isInboxLibraryId = (id: string) => id.startsWith('inbox:');
const isUnfiledReference = (reference: ReferenceRow) => reference.access === 'owner'
  && !reference.libraryIds.some((id) => !isInboxLibraryId(id));
const treeReferenceKind = (reference: ReferenceRow) => referenceVisualKind(reference.format, reference.hasText);
const createTreeReferenceGlyph=(reference:ReferenceRow):HTMLElement=>{
  const fileKind=treeReferenceKind(reference),itemKind=bibliographicVisualKind(reference.type),processes=referenceProcessKinds(reference);
  const linkState=referenceLinkState(reference);const glyph=document.createElement('span');glyph.className=`tree-reference-glyph item-${itemKind} is-${linkState}`;glyph.dataset.fileKind=fileKind;
  glyph.classList.toggle('needs-ocr',reference.needsOcr);glyph.classList.toggle('has-narration',reference.hasKokoroNarration||reference.hasChirpNarration);
  const formatLabel=({pdf:'PDF',djvu:'DjVu',ebook:'Ebook',text:'text document','no-text':'no extracted text'} as const)[fileKind];
  glyph.title=[bibliographicVisualLabel(itemKind),linkState==='unlinked'?'No associated file':formatLabel,...processes.map(referenceProcessLabel),reference.needsOcr?'needs OCR':''].filter(Boolean).join(' · ');glyph.setAttribute('aria-label',glyph.title);
  if(processes.length){const dots=document.createElement('span');dots.className='tree-process-dots';dots.setAttribute('aria-hidden','true');for(const process of processes){const dot=document.createElement('i');dot.className=`tree-process-dot is-${process}`;dots.appendChild(dot);}glyph.appendChild(dots);}
  return glyph;
};
const referenceState = (reference: any): string => {
  const active = (reference.jobs || []).find((job:any) => job.status === 'running' || job.status === 'queued');
  const failed = (reference.jobs || []).find((job:any) => job.status === 'failed');
  const hasOriginal = (reference.artifacts || []).some((artifact:any) => artifact.kind === 'original');
  const hasText = (reference.artifacts || []).some((artifact:any) => artifact.kind === 'markdown');
  if (active) return active.stage;
  if (failed) return 'failed';
  if (!hasOriginal) return 'missing file';
  if (!hasText) return 'no extracted text';
  return 'ready';
};
const bibliographicFieldsFromReference=(reference:any):Record<string,string>=>{const source=reference.source||{};const values={...(source.bibtex||{}),...(source.biblatexFields||{})};const allowed=new Set<string>(BIBLATEX_FIELD_KEYS);return Object.fromEntries(Object.entries(values).filter(([key])=>allowed.has(key)).map(([key,value])=>[key,Array.isArray(value)?value.map(String).join('; '):String(value||'')]).filter(([,value])=>value));};
const rowFromCatalogReference = (reference: any): ReferenceRow => ({
  id: reference.id,
  citeKey: reference.citeKey,
  type: normalizeBibliographicType(reference.type),
  title: reference.title,
  contributors: normalizeContributors(reference.contributors || []),
  contributorsDisplay: contributorSummary(reference.contributors || []),
  year: reference.issued?.year || '',
  isbn: (reference.identifiers?.isbn || []).join('; '),
  language: reference.language || '',
  tags: (reference.tags || []).join(', '),
  tagList: (reference.tags || []).map(String),
  keywords: Array.isArray(reference.source?.keywords) ? reference.source.keywords.map(String) : String(reference.source?.bibtex?.keywords || '').split(/[,;\n]+/).map((item) => item.trim()).filter(Boolean),
  abstract: reference.abstract || '',
  publisher: reference.publisher || '',
  publisherPlace: reference.publisherPlace || '',
  url: reference.url || '',
  bibliographicFields: bibliographicFieldsFromReference(reference),
  format: referenceFileType(reference),
  fileType: referenceFileType(reference).toUpperCase() || '—',
  filename: String(reference.source?.originalFilename || reference.title),
  dateAdded: reference.createdAt || '',
  lastReadAt: reference.lastReadAt || '',
  sourceProvider: String(reference.sourceProvider ?? reference.source?.provider ?? ''),
  zoteroMapped: Boolean(reference.zoteroMapped ?? reference.source?.zoteroData),
  sizeBytes: Number((reference.artifacts || []).find((artifact:any) => artifact.kind === 'original')?.sizeBytes || 0),
  libraryIds: reference.libraryIds || [],
  status: referenceState(reference),
  hasOriginal: (reference.artifacts || []).some((artifact:any) => artifact.kind === 'original'),
  hasStructure: (reference.artifacts || []).some((artifact:any) => artifact.kind === 'structure'),
  hasText: (reference.artifacts || []).some((artifact:any) => artifact.kind === 'markdown'),
  hasOpenAlex: Boolean(reference.hasOpenAlex || reference.openAlexId || reference.paperStatus === 'ready' || reference.source?.scholarly?.resolutionStatus === 'resolved'),
  hasAnnotations: Boolean(reference.hasAnnotations || Number(reference.annotationCount || 0) > 0),
  hasKokoroNarration: (reference.artifacts || []).some((artifact:any) => artifact.kind === 'kokoro-audio'),
  hasChirpNarration: (reference.artifacts || []).some((artifact:any) => artifact.kind === 'chirp-audio'),
  needsOcr: referenceFileType(reference) === 'pdf' && (reference.artifacts || []).some((artifact:any) => artifact.kind === 'original')
    && (!(reference.artifacts || []).some((artifact:any) => artifact.kind === 'markdown') || Number(reference.wordCount || 0) < 20),
  access: reference.access || 'owner',
});

export function mountSeshatWorkspace(root: HTMLElement): void {
  const payload = readPayload();
  payload.keywordStyles ||= {};
  payload.smartFolders ||= [];
  payload.chirpEnabled = Boolean(payload.chirpEnabled);
  payload.references.forEach((reference) => { reference.type = normalizeBibliographicType(reference.type); });
  const references = new Map(payload.references.map((reference) => [reference.id, reference]));
  const host = root.querySelector<HTMLElement>('[data-dockview-host]');
  const tree = root.querySelector<HTMLElement>('[data-library-tree]');
  const search = root.querySelector<HTMLInputElement>('[data-tree-search]');
  const treeOrderControl = root.querySelector<HTMLSelectElement>('[data-tree-order]');
  const saveState = root.querySelector<HTMLElement>('[data-save-state]');
  type TreeOrder = 'az' | 'za' | 'recent' | 'size';
  const storedTreeOrder = window.localStorage.getItem(TREE_ORDER_KEY);
  let treeOrder: TreeOrder = storedTreeOrder === 'za' || storedTreeOrder === 'recent' || storedTreeOrder === 'size' ? storedTreeOrder : 'az';
  let lastRead: Record<string, number> = {};
  try { lastRead = JSON.parse(window.localStorage.getItem(TREE_LAST_READ_KEY) || '{}'); } catch { lastRead = {}; }
  if (treeOrderControl) treeOrderControl.value = treeOrder;
  const isPhoneLayout=()=>window.matchMedia('(max-width: 1000px) and (pointer: coarse)').matches;
  const consoleRoot = root.querySelector<HTMLElement>('[data-workspace-console]');
  const consoleCurrent = root.querySelector<HTMLElement>('[data-console-current]');
  const consoleCount = root.querySelector<HTMLElement>('[data-console-count]');
  const consoleDrawer = root.querySelector<HTMLElement>('[data-console-drawer]');
  const consoleLog = root.querySelector<HTMLOListElement>('[data-console-log]');
  const consoleToggle = root.querySelector<HTMLButtonElement>('[data-console-toggle]');
  const consoleClear = root.querySelector<HTMLButtonElement>('[data-console-clear]');
  const consoleResizeHandle = root.querySelector<HTMLElement>('[data-console-resize-handle]');
  const consoleHeaderToggle = root.querySelector<HTMLButtonElement>('[data-workspace-console-button]');
  const keywordFilter = root.querySelector<HTMLInputElement>('[data-keyword-filter]');
  const keywordCloud = root.querySelector<HTMLElement>('[data-keyword-cloud]');
  const keywordCount = root.querySelector<HTMLElement>('[data-keyword-count]');
  const keywordPod = root.querySelector<HTMLDetailsElement>('[data-keyword-pod]');
  const keywordPodResizer = root.querySelector<HTMLElement>('[data-keyword-pod-resizer]');
  const propertiesContent = root.querySelector<HTMLElement>('[data-properties-content]');
  const narrationProgress=root.querySelector<HTMLElement>('[data-narration-progress]');const narrationProgressLabel=root.querySelector<HTMLElement>('[data-narration-progress-label]');const narrationProgressValue=root.querySelector<HTMLElement>('[data-narration-progress-value]');const narrationProgressBar=root.querySelector<HTMLProgressElement>('[data-narration-progress-bar]');let narrationProgressTimer=0;
  if (!host || !tree || !search || !saveState || !consoleRoot || !consoleCurrent || !consoleCount || !consoleDrawer || !consoleLog || !consoleToggle) return;

  let api: DockviewApi;
  let catalogTable: VirtualCatalogTableHandle<ReferenceRow> | null = null;
  let catalogGallery: CatalogGalleryHandle<ReferenceRow> | null = null;
  let catalogViewMode: 'list' | 'gallery' = (localStorage.getItem('seshat.catalog.view.v1') === 'gallery') ? 'gallery' : 'list';
  const loadCatalogSort = (): CatalogSortState => {
    try {
      const parsed = JSON.parse(localStorage.getItem('seshat.catalog.sort.v1') || 'null');
      if (parsed && (parsed.dir === 'asc' || parsed.dir === 'desc') && typeof parsed.key === 'string') {
        return { key: parsed.key, dir: parsed.dir };
      }
    } catch {}
    return { key: null, dir: null };
  };
  let catalogSort: CatalogSortState = loadCatalogSort();
  let getSortedCatalogRows: () => ReferenceRow[] = () => visibleCatalogRows;
  let syncCatalogViewMode: (() => void) | null = null;
  let syncCatalogContextColumns: (() => void) | null = null;
  let catalogQuery = '';
  let catalogFilterStatus: HTMLElement | null = null;
  let activeLibrary: string | null = null;
  let activeSmartFolder: string | null = null;
  let activeVirtualFolder: 'duplicates' | 'inbox-audit' | 'recently-read' | null = null;
  let orphanCount:number|null=null;
  let inboxAuditScope: 'all' | 'possible' | 'bibtex' | 'uploads' | 'local' = 'all';
  let activeKeyword: string | null = null;
  let activeReference: string | null = payload.references[0]?.id || null;
  let previewRender: ((referenceId: string) => void) | null = null;
  const documentDisposers = new WeakMap<HTMLElement, () => void>();
  const readerSearchDisposers = new WeakMap<HTMLElement, () => void>();
  const readAloudDisposers = new WeakMap<HTMLElement, () => void>();
  const selectedReferences = new Set<string>();
  const pendingAnnotationEdits = new Map<string,string>();
  let treeSelectionAnchor: string | null = null;
  let treeRevealReferenceId: string | null = null;
  let dragSelectionBackup: string[] | null = null;
  let altLocateArmed = false;
  const committed = new Map(payload.references.map((reference) => [reference.id, { ...reference }]));
  const saveTimers = new Map<string, number>();
  const activities: Activity[] = [];
  const bibliographyFiles = new Map<string, File[]>();
  const collapsedLibraries = new Set<string>(JSON.parse(window.localStorage.getItem(TREE_STATE_KEY) || '[]'));
  let shortcutPrefix = ''; let shortcutPrefixTimer = 0;
  let quickfinder: HTMLElement | null = null;

  const syncTreeSelection = () => {
    tree.querySelectorAll<HTMLElement>('.tree-reference.selected').forEach((item) => item.classList.remove('selected'));
    selectedReferences.forEach((id) => {
      tree.querySelectorAll<HTMLElement>(`.tree-reference[data-reference-id="${CSS.escape(id)}"]`).forEach((item) => item.classList.add('selected'));
    });
  };

  const duplicateFingerprint = (reference: ReferenceRow) => potentialDuplicateFingerprint({
    title: reference.title,
    issued: parsePublicationYear(reference.year) === undefined ? undefined : { year: parsePublicationYear(reference.year) },
    contributors: reference.contributors,
    identifiers: {
      doi: reference.bibliographicFields.doi || undefined,
      isbn: reference.isbn.split(/[;,\n]+/).map((value) => value.trim()).filter(Boolean),
    },
  });
  const duplicateSnapshot = () => {
    const candidates = new Map<string,ReferenceRow[]>();
    payload.references.filter((reference) => reference.access === 'owner').forEach((reference) => {
      const fingerprint = duplicateFingerprint(reference); if (!fingerprint) return;
      candidates.set(fingerprint,[...(candidates.get(fingerprint)||[]),reference]);
    });
    const groups = [...candidates.entries()].filter(([,rows]) => rows.length > 1)
      .sort((left,right) => normalize(left[1][0]?.title).localeCompare(normalize(right[1][0]?.title)));
    const fingerprints = new Map<string,string>();
    groups.forEach(([fingerprint,rows]) => rows.forEach((row) => fingerprints.set(row.id,fingerprint)));
    return { groups, fingerprints, ids:new Set(fingerprints.keys()) };
  };
  const createInboxAuditSnapshot = () => buildInboxAudit(payload.references.map((reference) => ({
    id: reference.id,
    title: reference.title,
    year: reference.year,
    sourceProvider: reference.sourceProvider,
    zoteroMapped: reference.zoteroMapped,
    unfiled: isUnfiledReference(reference),
  })));
  let inboxAuditState = createInboxAuditSnapshot();
  const refreshInboxAudit = () => { inboxAuditState = createInboxAuditSnapshot(); };
  const inboxAuditKindsForScope = (): Set<InboxAuditKind> | null => {
    if (inboxAuditScope === 'possible') return new Set(['possible-zotero-match']);
    if (inboxAuditScope === 'bibtex') return new Set(['legacy-bibtex']);
    if (inboxAuditScope === 'uploads') return new Set(['manual-upload']);
    if (inboxAuditScope === 'local') return new Set(['local-only']);
    return null;
  };
  const libraryPath = (libraryId:string) => {
    const parts:string[]=[];const visited=new Set<string>();let current=payload.libraries.find((library)=>library.id===libraryId);
    while(current&&!visited.has(current.id)){visited.add(current.id);parts.unshift(current.name);current=current.parentId?payload.libraries.find((library)=>library.id===current!.parentId):undefined;}
    return parts.join(' › ');
  };
  const libraryBranchIds = (libraryId:string) => collectLibraryBranchIds(payload.libraries, libraryId);
  const referenceLocations = (reference:ReferenceRow) => {
    const filedIds=reference.libraryIds.filter((id)=>!isInboxLibraryId(id));
    if(!filedIds.length)return ['Inbox'];
    return [...new Set(filedIds.map((id)=>libraryPath(id)||`Unknown collection · ${id}`).filter(Boolean))];
  };
  const referenceLocationText = (reference:ReferenceRow) => referenceLocations(reference).join(' · ');
  const computeFilteredRows = () => {
    const query = normalize(catalogQuery);
    const smartFolder = activeSmartFolder ? payload.smartFolders.find((folder) => folder.id === activeSmartFolder) : undefined;
    const activeBranch = activeLibrary && !isInboxLibraryId(activeLibrary) ? libraryBranchIds(activeLibrary) : null;
    let rows = payload.references.filter((reference) => (!activeLibrary
      || (isInboxLibraryId(activeLibrary) ? isUnfiledReference(reference) : Boolean(activeBranch && belongsToLibraryBranch(reference.libraryIds, activeBranch))))
      && (!smartFolder || referenceMatchesSmartFolder(reference, smartFolder.filters))
      && (!activeKeyword || referenceMatchesCatalogFacet(reference, activeKeyword))
      && (!query || [reference.title, reference.contributorsDisplay, reference.citeKey, reference.tags, reference.publisher, reference.filename, reference.status, referenceLocationText(reference)]
        .some((value) => normalize(value).includes(query))));
    if (activeVirtualFolder === 'duplicates') {
      const snapshot = duplicateSnapshot();
      rows = rows.filter((reference) => snapshot.ids.has(reference.id)).sort((left,right) => {
        const leftKey=snapshot.fingerprints.get(left.id)||'',rightKey=snapshot.fingerprints.get(right.id)||'';
        return leftKey.localeCompare(rightKey)||normalize(left.title).localeCompare(normalize(right.title))||left.id.localeCompare(right.id);
      });
    }
    if (activeVirtualFolder === 'inbox-audit') {
      const kinds = inboxAuditKindsForScope();
      rows = rows.filter((reference) => {
        const audit = inboxAuditState.byId.get(reference.id);
        return Boolean(audit && (!kinds || kinds.has(audit.kind)));
      }).sort((left,right) => {
        const leftAudit=inboxAuditState.byId.get(left.id),rightAudit=inboxAuditState.byId.get(right.id);
        const priority=(kind?:InboxAuditKind)=>kind==='possible-zotero-match'?0:kind==='legacy-bibtex'?1:kind==='manual-upload'?2:3;
        return priority(leftAudit?.kind)-priority(rightAudit?.kind)||normalize(left.title).localeCompare(normalize(right.title));
      });
    }
    if (activeVirtualFolder === 'recently-read') rows = sortRecentlyRead(rows);
    return rows;
  };
  // Handsontable invokes renderers and `cells()` many times. Keep the current
  // projection stable so a single cell render never scans the entire catalog.
  let visibleCatalogRows = computeFilteredRows();
  const filteredRows = () => visibleCatalogRows;
  const setOpenDragData = (transfer: DataTransfer | null, ids: string[]) => {
    if (!transfer || !ids.length) return;const unique=[...new Set(ids)];transfer.effectAllowed='copyMove';transfer.setData(REFERENCE_OPEN_DRAG_MIME,JSON.stringify(unique));transfer.setData(REFERENCE_MOVE_DRAG_MIME,JSON.stringify(unique));transfer.setData(REFERENCE_SINGLE_DRAG_MIME,unique[0]);transfer.setData('text/plain',unique[0]);
  };
  const refreshTable = () => {
    refreshInboxAudit();
    visibleCatalogRows = computeFilteredRows();
    catalogTable?.loadData(visibleCatalogRows);
    if (catalogViewMode === 'gallery') catalogGallery?.setItems(getSortedCatalogRows(), true);
    syncCatalogContextColumns?.();
    if (catalogFilterStatus) {
      const groups=activeVirtualFolder==='duplicates'?duplicateSnapshot().groups.length:0;
      catalogFilterStatus.textContent = activeVirtualFolder==='duplicates'
        ? `${visibleCatalogRows.length} duplicate items · ${groups} groups`
        : activeVirtualFolder==='inbox-audit'
          ? `${visibleCatalogRows.length} audit items · ${inboxAuditState.counts.possible} possible Zotero matches`
        : activeVirtualFolder==='recently-read'
          ? `${visibleCatalogRows.length} read items · newest first`
        : `${visibleCatalogRows.length} / ${payload.references.length}`;
    }
  };

  const setSaveState = (state: string, tone: 'ready' | 'saving' | 'error' = 'ready') => {
    saveState.textContent = state;
    saveState.dataset.tone = tone;
  };
  const setNarrationProgress=(label:string,progress:number,state:'working'|'complete'|'error'='working')=>{if(!narrationProgress||!narrationProgressLabel||!narrationProgressValue||!narrationProgressBar)return;window.clearTimeout(narrationProgressTimer);const value=Math.max(0,Math.min(100,Math.round(progress)));narrationProgress.hidden=false;narrationProgress.dataset.state=state;narrationProgressLabel.textContent=label;narrationProgressValue.textContent=state==='error'?'Error':`${value}%`;narrationProgressBar.value=value;if(state!=='working')narrationProgressTimer=window.setTimeout(()=>{narrationProgress.hidden=true;},state==='complete'?3500:7000);};
  const PROCESSING_DONE_STATES = new Set(['ready', 'failed', 'missing file', 'no extracted text']);
  const processingReferences = new Set<string>();
  const setProcessing = (referenceId: string, busy: boolean) => {
    if (busy === processingReferences.has(referenceId)) return;
    if (busy) processingReferences.add(referenceId); else processingReferences.delete(referenceId);
    renderTree(search.value);
    if (processingReferences.size > 0) setSaveState(`processing ${processingReferences.size} item${processingReferences.size === 1 ? '' : 's'}…`, 'saving');
    else setSaveState('ready');
  };
  const isProcessingReference = (reference: ReferenceRow) => processingReferences.has(reference.id)
    || Boolean((reference as any).status && !PROCESSING_DONE_STATES.has(String((reference as any).status)));

  const dialogShell = (title: string) => {
    const dialog = document.createElement('dialog'); dialog.className = 'seshat-dialog';
    const header = document.createElement('header');
    const heading = document.createElement('h2'); setInlineTitle(heading,title);
    const close = document.createElement('button'); close.type = 'button'; close.className = 'dialog-close'; close.textContent = '×'; close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => dialog.close()); header.append(heading, close); dialog.appendChild(header);
    dialog.addEventListener('close', () => dialog.remove());
    const parentContainer = document.fullscreenElement || document.querySelector('.maximized-pod') || root;
    parentContainer.appendChild(dialog);
    dialog.showModal();
    return dialog;
  };

  const requestText = (title: string, labelText: string, value = '', submitLabel = 'Save'): Promise<string | null> => new Promise((resolve) => {
    const dialog = dialogShell(title); const form = document.createElement('form'); form.className = 'dialog-form';
    const label = document.createElement('label'); label.textContent = labelText;
    const input = document.createElement('input'); input.type = 'text'; input.value = value; input.autocomplete = 'off'; label.appendChild(input);
    const actions = document.createElement('footer');
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
    const submit = document.createElement('button'); submit.type = 'submit'; submit.className = 'primary'; submit.textContent = submitLabel;
    actions.append(cancel, submit); form.append(label, actions); dialog.appendChild(form);
    let settled = false; const finish = (result: string | null) => { if (settled) return; settled = true; resolve(result); dialog.close(); };
    cancel.addEventListener('click', () => finish(null)); dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener('close', () => { if (!settled) { settled = true; resolve(null); } });
    form.addEventListener('submit', (event) => { event.preventDefault(); const result = input.value.trim(); if (result) finish(result); else input.focus(); });
    window.requestAnimationFrame(() => { input.focus(); input.select(); });
  });

  const confirmAction = (title: string, message: string, confirmLabel: string): Promise<boolean> => new Promise((resolve) => {
    const dialog = dialogShell(title); const body = document.createElement('div'); body.className = 'dialog-confirm';
    const copy = document.createElement('p'); copy.textContent = message;
    const actions = document.createElement('footer');
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
    const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'danger'; confirm.textContent = confirmLabel;
    actions.append(cancel, confirm); body.append(copy, actions); dialog.appendChild(body);
    let settled = false; const finish = (result: boolean) => { if (settled) return; settled = true; resolve(result); dialog.close(); };
    cancel.addEventListener('click', () => finish(false)); confirm.addEventListener('click', () => finish(true));
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(false); });
    dialog.addEventListener('close', () => { if (!settled) { settled = true; resolve(false); } });
  });

  const renderActivities = () => {
    const keepPinnedToLatest = consoleDrawer.hidden || consoleDrawer.scrollHeight - consoleDrawer.scrollTop - consoleDrawer.clientHeight < 36;
    const active = activities.filter((activity) => activity.state === 'working');
    const ordered = [...activities].sort((left, right) => left.updatedAt - right.updatedAt);
    const latest = ordered.at(-1);
    consoleRoot.dataset.state = active.length ? 'working' : latest?.state || 'idle';
    consoleCurrent.textContent = latest?.message || 'Ready · drop PDF, DOCX, TXT, EPUB, WEBARCHIVE, DJVU or BIB anywhere';
    consoleCount.textContent = `${active.length} ${active.length === 1 ? 'job' : 'jobs'}`;
    if(consoleClear)consoleClear.disabled=activities.length===0;
    consoleLog.replaceChildren();
    ordered.slice(-300).forEach((activity) => {
      const item = document.createElement('li'); item.dataset.state = activity.state;
      const mark = document.createElement('span'); mark.textContent = activity.state === 'working' ? '●' : activity.state === 'complete' ? '✓' : '×';
      const entry = document.createElement('div'); entry.className = 'console-entry';
      const header = document.createElement('div'); header.className = 'console-entry-header';
      const timestamp = document.createElement('time'); timestamp.dateTime = new Date(activity.updatedAt).toISOString(); timestamp.textContent = new Date(activity.updatedAt).toLocaleTimeString([], { hour12: false });
      const channel = document.createElement('span'); channel.className = 'console-channel'; channel.textContent = activity.channel || 'process';
      const message = document.createElement('span'); message.className = 'console-message'; message.textContent = activity.message;
      header.append(timestamp, channel, message); entry.appendChild(header);
      if (activity.raw) { const raw = document.createElement('pre'); raw.textContent = activity.raw; entry.appendChild(raw); }
      item.append(mark, entry);
      if (activity.mapReady && activity.referenceId) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Open map';
        button.addEventListener('click', () => controller.openDerivative(activity.referenceId!, 'structure')); item.appendChild(button);
      }
      consoleLog.appendChild(item);
    });
    if (keepPinnedToLatest && !consoleDrawer.hidden) window.requestAnimationFrame(() => { consoleDrawer.scrollTop = consoleDrawer.scrollHeight; });
  };

  const updateActivity = (id: string, patch: Partial<Activity>) => {
    const activity = activities.find((item) => item.id === id);
    if (activity) Object.assign(activity, patch, { updatedAt: Date.now() });
    else activities.push({ id, message: patch.message || 'Working…', state: patch.state || 'working', referenceId: patch.referenceId, mapReady: patch.mapReady, channel: patch.channel || 'process', raw: patch.raw, updatedAt: Date.now() });
    if (activities.length > 300) activities.splice(0, activities.length - 300);
    renderActivities();
  };

  let consoleTraceSequence = 0;
  const consoleRaw = (value: unknown): string => {
    if (typeof value === 'string') return value;
    try { const serialized = JSON.stringify(value, null, 2); return serialized === undefined ? String(value) : serialized; }
    catch { return String(value); }
  };
  const appendConsoleTrace = (channel: 'openalex' | 'graph', message: string, raw: unknown, state: Activity['state'] = 'complete') => {
    activities.push({ id: `trace-${Date.now()}-${consoleTraceSequence++}`, message, state, channel, raw: consoleRaw(raw), updatedAt: Date.now() });
    if (activities.length > 300) activities.splice(0, activities.length - 300);
    renderActivities();
  };
  const consoleRequestBody = (body: BodyInit | null | undefined) => {
    if (typeof body !== 'string') return body ? `[${body.constructor?.name || 'Body'}]` : undefined;
    try { return JSON.parse(body); } catch { return body; }
  };
  const nativeFetch = window.fetch.bind(window);
  const fetchConsoleJson = async (channel: 'openalex' | 'graph', label: string, url: string, init: RequestInit = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    const request = { method, url, headers: init.headers || {}, body: consoleRequestBody(init.body) };
    appendConsoleTrace(channel, `→ ${method} ${label}`, request);
    const startedAt = performance.now();
    try {
      const response = await nativeFetch(url, init);
      const rawText = await response.clone().text();
      let body: unknown = rawText;
      try { body = rawText ? JSON.parse(rawText) : null; } catch { /* Preserve non-JSON responses verbatim. */ }
      appendConsoleTrace(channel, `← ${response.status} ${label} · ${Math.round(performance.now() - startedAt)} ms`, {
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers.entries()),
        body,
      }, response.ok ? 'complete' : 'error');
      return { response, data: body as any };
    } catch (error) {
      appendConsoleTrace(channel, `× NETWORK ${label} · ${Math.round(performance.now() - startedAt)} ms`, {
        request,
        error: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error),
      }, 'error');
      throw error;
    }
  };
  const traceableRequest = (url: string, init: RequestInit) => {
    if (url.includes('/api/papers/')) return { channel: 'openalex' as const, label: url.split('?')[0] };
    if (url.includes('/api/knowledge-graph/neighborhood') || url.includes('/api/knowledge-graph/expand')) return { channel: 'openalex' as const, label: url.split('?')[0] };
    if (url.includes('/api/knowledge-graph')) return { channel: 'graph' as const, label: url.split('?')[0] };
    if (url.includes('/api/library/actions') && consoleRaw(consoleRequestBody(init.body)).includes('scholarly')) return { channel: 'openalex' as const, label: '/api/library/actions' };
    return null;
  };
  window.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const trace = traceableRequest(url, init);
    if (!trace) return nativeFetch(input, init);
    const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const request = { method, url, headers: init.headers || (input instanceof Request ? Object.fromEntries(input.headers.entries()) : {}), body: consoleRequestBody(init.body) };
    appendConsoleTrace(trace.channel, `→ ${method} ${trace.label}`, request);
    const startedAt = performance.now();
    try {
      const response = await nativeFetch(input, init);
      const rawText = await response.clone().text();
      let body: unknown = rawText;
      try { body = rawText ? JSON.parse(rawText) : null; } catch { /* Preserve non-JSON responses verbatim. */ }
      appendConsoleTrace(trace.channel, `← ${response.status} ${trace.label} · ${Math.round(performance.now() - startedAt)} ms`, {
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers.entries()),
        body,
      }, response.ok ? 'complete' : 'error');
      return response;
    } catch (error) {
      appendConsoleTrace(trace.channel, `× NETWORK ${trace.label} · ${Math.round(performance.now() - startedAt)} ms`, {
        request,
        error: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error),
      }, 'error');
      throw error;
    }
  }) as typeof window.fetch;

  const saveReference = async (row: ReferenceRow) => {
    setSaveState('saving…', 'saving');
    const form = new FormData();
    form.set('title', row.title);
    form.set('contributors', JSON.stringify(row.contributors));
    form.set('year', String(row.year || ''));
    form.set('isbns', row.isbn);
    form.set('citeKey', row.citeKey);
    form.set('type', row.type);
    form.set('language', row.language);
    form.set('tags', row.tags);
    form.set('abstract', row.abstract);
    form.set('publisher', row.publisher);
    form.set('publisherPlace', row.publisherPlace);
    form.set('url', row.url);
    form.set('bibliographicFields', JSON.stringify(row.bibliographicFields));
    const response = await fetch(`/api/library/${row.id}/metadata`, { method: 'POST', body: form });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Save failed');
    invalidateMetadataSuggestions();
    committed.set(row.id, { ...row });
    if (result.storageRename?.ok === false) {
      setSaveState(result.storageRename.warning || 'saved; Wasabi filename unchanged', 'error');
    } else {
      setSaveState(result.storageRename?.to ? 'saved · Wasabi file renamed' : 'saved', 'ready');
      window.setTimeout(() => setSaveState('ready'), 1500);
    }
    return result;
  };

  const scheduleSave = (row: ReferenceRow) => {
    const existing = saveTimers.get(row.id);
    if (existing) window.clearTimeout(existing);
    saveTimers.set(row.id, window.setTimeout(async () => {
      saveTimers.delete(row.id);
      try { await saveReference(row); }
      catch (error) {
        const previous = committed.get(row.id);
        if (previous) Object.assign(row, previous);
        refreshTable();
        setSaveState(error instanceof Error ? error.message : 'save failed', 'error');
      }
    }, 500));
  };

  const selectedIds = () => [...selectedReferences].filter((id) => references.has(id));
  const bibtexEscape = (value: unknown) => String(value ?? '').replace(/[{}]/g, '').trim();
  const toBetterBibtex = (rows: ReferenceRow[]) => rows.map((row) => {
    const byRole = (role: Contributor['role']) => row.contributors.filter((person) => person.role === role)
      .map((person) => person.literal || [person.family, person.given].filter(Boolean).join(', ')).filter(Boolean).join(' and ');
    const composer = byRole('composer');
    const author = row.type === 'score' ? composer || byRole('author') : byRole('author');
    const personFields=CONTRIBUTOR_ROLES.filter((role)=>!['author','composer','contributor'].includes(role)).map((role)=>[role,byRole(role)] as [string,string]);
    const fields: Array<[string, string]> = [...Object.entries(row.bibliographicFields),
      ['title', row.title],
      ['author', author],
      ...personFields,
      ['composer', composer],
      ['year', String(row.year || '')],
      ['publisher', row.publisher],
      ['location', row.publisherPlace],
      ['howpublished', row.type === 'score' ? 'Musical score' : ''],
      ['isbn', row.isbn],
      ['url', row.url],
      ['language', row.language],
      ['abstract', row.abstract],
      ['keywords', row.tags],
    ].filter((field): field is [string, string] => Boolean(field[1]?.trim()));
    const uniqueFields=[...new Map(fields.map(([key,value])=>[key,[key,value] as [string,string]])).values()];
    const body = uniqueFields.map(([key, value]) => `  ${key} = {${bibtexEscape(value)}}`).join(',\n');
    return `@${biblatexEntryTypeFor(row.type)}{${row.citeKey || row.id},\n${body}\n}`;
  }).join('\n\n');
  const apaContributor = (person: Contributor) => {
    if (person.literal) return person.literal;
    const initials = String(person.given || '').split(/\s+/).filter(Boolean).map((part) => `${part[0]?.toUpperCase()}.`).join(' ');
    return [person.family, initials].filter(Boolean).join(', ');
  };
  const toApa = (row: ReferenceRow) => {
    const primary = row.contributors.filter((person) => person.role === 'author');
    const people = (primary.length ? primary : row.contributors.filter((person) => person.role === 'editor')).map(apaContributor).filter(Boolean);
    const author = people.length > 1 ? `${people.slice(0, -1).join(', ')}, & ${people.at(-1)}` : people[0] || 'Unknown author';
    return `${author} (${row.year || 'n.d.'}). ${row.title}.${row.publisher ? ` ${row.publisher}.` : ''}${row.url ? ` ${row.url}` : ''}`;
  };
  const copyText = async (text: string, label: string) => {
    try { await navigator.clipboard.writeText(text); setSaveState(`${label} copied`); }
    catch { setSaveState('Clipboard access was denied', 'error'); }
  };
  const copyReferences = (ids: string[], format: 'apa' | 'bibtex') => {
    const rows = ids.map((id) => references.get(id)).filter((row): row is ReferenceRow => Boolean(row));
    if (!rows.length) { setSaveState('no references selected', 'error'); return; }
    void copyText(format === 'apa' ? rows.map(toApa).join('\n') : toBetterBibtex(rows), format === 'apa' ? 'APA citation' : 'Better BibTeX');
  };
  const pickAssociatedFile = (referenceId: string) => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.pdf,.docx,.txt,.epub,.webarchive,.djvu,.djv';
    input.addEventListener('change', () => { const file = input.files?.[0]; if (file) void replaceAssociatedFile(referenceId, file); });
    input.click();
  };
  const runReferenceAction = async (ids: string[], action: 'reprocess-metadata' | 'scholarly' | 'summarize' | 'extract' | 'relate') => {
    let label = 'AI summary';
    let message = 'Preparing AI summary';
    if (action === 'reprocess-metadata') { label = 'metadata re-processing'; message = 'Identifying title, author, year and publisher'; }
    else if (action === 'scholarly') { label = 'OpenAlex enrichment'; message = 'Resolving scholarly metadata and associations'; }
    else if (action === 'extract') { label = 'text extraction'; message = 'Extracting text and document structure'; }
    else if (action === 'relate') { label = 'entity relation extraction'; message = 'Extracting entity relations graph'; }

    if (!ids.length) { setSaveState('no editable references selected', 'error'); return; }
    setSaveState(`queueing ${label}…`, 'saving');
    const actionRequest = {
      method: 'POST',
      headers: {'content-type':'application/json'},
      body: JSON.stringify({ ids, action }),
    } satisfies RequestInit;
    const { response, data: result } = action === 'scholarly'
      ? await fetchConsoleJson('openalex', 'queue paper enrichment', '/api/library/actions', actionRequest)
      : await (async () => { const next = await fetch('/api/library/actions', actionRequest); return { response: next, data: await next.json().catch(() => ({})) }; })();
    if (!response.ok) { setSaveState(result.error || `Could not queue ${label}`, 'error'); return; }
    setSaveState(`${result.queued} ${result.queued === 1 ? 'item' : 'items'} queued for ${label}`);
    for (const id of ids) {
      updateActivity(`${action}-${id}`, { state: 'working', referenceId: id, message: `${references.get(id)?.title || id} · ${message}` });
      const reference = references.get(id);
      void followPipeline(id, `${action}-${id}`, reference?.filename || reference?.title || id).catch((error) => {
        updateActivity(`${action}-${id}`, { state: 'error', message: `${reference?.title || id} · ${error instanceof Error ? error.message : 'status unavailable'}` });
      });
    }
  };
  const deleteReferences = async (ids: string[]) => {
    for (const id of ids) await deleteReference(id);
    selectedReferences.clear();
    renderTree(search.value);
  };
  const removeReferencesFromCollection = async (ids: string[], requestedCollectionId: string | null = activeLibrary) => {
    if (!requestedCollectionId || isInboxLibraryId(requestedCollectionId)) return;
    const collectionId = requestedCollectionId;
    setSaveState('removing from collection…', 'saving');
    let removed = 0;
    for (const id of ids) {
      const response = await fetch(`/api/library/${encodeURIComponent(id)}/libraries?libraryId=${encodeURIComponent(collectionId)}`, { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setSaveState(result.error || 'Could not remove item from collection', 'error'); continue; }
      const reference = references.get(id);
      if (reference) reference.libraryIds = Array.isArray(result.libraryIds) ? result.libraryIds : reference.libraryIds.filter((libraryId) => libraryId !== collectionId);
      removed += 1;
    }
    selectedReferences.clear(); refreshTable(); renderTree(search.value);
    setSaveState(`${removed} ${removed === 1 ? 'item' : 'items'} removed from collection`);
  };
  const openKokoroNarration = (reference: ReferenceRow) => {
    const dialog=dialogShell(`Kokoro narration · ${reference.title}`);const form=document.createElement('form');form.className='dialog-form';
    const languageLabel=document.createElement('label');languageLabel.textContent='Language';const language=document.createElement('select');
    [['es','Spanish'],['en','English']].forEach(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;option.selected=normalizeReaderLanguage(reference.language||navigator.language)===value;language.appendChild(option);});languageLabel.appendChild(language);
    const voiceLabel=document.createElement('label');voiceLabel.textContent='Voice';const voice=document.createElement('select');voiceLabel.appendChild(voice);
    const renderVoices=()=>{voice.replaceChildren();const code=language.value;KOKORO_VOICES.filter((item)=>code==='es'?item.id.startsWith('e'):!item.id.startsWith('e')).forEach((item)=>{const option=document.createElement('option');option.value=item.id;option.textContent=item.label;voice.appendChild(option);});};language.onchange=renderVoices;renderVoices();
    const note=document.createElement('p');note.textContent='Creates cached OGG/Opus segments in Wasabi. Keep this workspace open until rendering finishes.';
    const footer=document.createElement('footer');const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();const submit=document.createElement('button');submit.type='submit';submit.className='primary';submit.textContent='Render narration';footer.append(cancel,submit);form.append(languageLabel,voiceLabel,note,footer);dialog.appendChild(form);
    form.onsubmit=(event)=>{event.preventDefault();const selectedLanguage=language.value,selectedVoice=voice.value;dialog.close();const activityId=`kokoro-narration-${reference.id}`;updateActivity(activityId,{state:'working',referenceId:reference.id,message:`${reference.title} · preparing Kokoro narration`});setNarrationProgress(`Kokoro · ${reference.title}`,0);setSaveState('rendering Kokoro narration…','saving');void readAloud.renderNarration(reference.id,selectedLanguage,selectedVoice,(message,progress)=>{updateActivity(activityId,{state:'working',referenceId:reference.id,message:`${reference.title} · ${message}`});setNarrationProgress(`Kokoro · ${reference.title}`,progress??0);setSaveState(message,'saving');}).then((segments)=>{reference.hasKokoroNarration=true;renderTree(search.value);updateActivity(activityId,{state:'complete',referenceId:reference.id,message:`${reference.title} · ${segments} OGG ${segments===1?'segment':'segments'} ready`});setNarrationProgress(`Kokoro · ${reference.title}`,100,'complete');setSaveState('Kokoro narration ready');}).catch((error)=>{const message=error instanceof Error?error.message:'Narration failed';updateActivity(activityId,{state:'error',referenceId:reference.id,message:`${reference.title} · ${message}`});setNarrationProgress(`Kokoro · ${message}`,0,'error');setSaveState(message,'error');});};
  };
  const eraseKokoroNarrations = async (ids:string[]) => {
    setSaveState('erasing Kokoro narration…','saving');let erased=0;
    for(const id of ids){const response=await fetch(`/api/library/${encodeURIComponent(id)}/narration`,{method:'DELETE'});const result=await response.json().catch(()=>({}));if(!response.ok){setSaveState(result.error||'Narration could not be erased','error');continue;}const reference=references.get(id);if(reference)reference.hasKokoroNarration=false;erased+=1;}
    renderTree(search.value);setSaveState(`${erased} Kokoro ${erased===1?'narration':'narrations'} erased`);
  };
  const openChirpNarration = (reference:ReferenceRow) => {
    const dialog=dialogShell(`Google Chirp narration · ${reference.title}`),form=document.createElement('form');form.className='dialog-form';
    const languageLabel=document.createElement('label');languageLabel.textContent='Language';const language=document.createElement('select');
    [['es','Español'],['en','English'],['de','Deutsch'],['nb','Norsk bokmål'],['fr','Français'],['it','Italiano']].forEach(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;option.selected=normalizeReaderLanguage(reference.language||navigator.language)===value;language.appendChild(option);});languageLabel.appendChild(language);
    const voiceLabel=document.createElement('label');voiceLabel.textContent='Voice';const voice=document.createElement('select');voiceLabel.appendChild(voice);
    const note=document.createElement('p');note.textContent='Checking the monthly Google Chirp balance…';
    const footer=document.createElement('footer');const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();const submit=document.createElement('button');submit.type='submit';submit.className='primary';submit.textContent='Render narration';submit.disabled=true;footer.append(cancel,submit);form.append(languageLabel,voiceLabel,note,footer);dialog.appendChild(form);
    let source='',status:any=null;
    const renderVoices=()=>{voice.replaceChildren();chirpVoicesForLanguage(language.value).forEach((item)=>{const option=document.createElement('option');option.value=item.id;option.textContent=item.label;voice.appendChild(option);});if(status&&source){const required=narrationCharacterCount(source,language.value),remaining=Number(status.remaining||0);note.textContent=`This render uses about ${required.toLocaleString()} characters · ${remaining.toLocaleString()} remain · renews ${new Date(status.renewsAt).toLocaleDateString()}.`;submit.disabled=!status.configured||required>remaining;}};
    language.onchange=renderVoices;renderVoices();
    void Promise.all([fetch(`/api/library/${encodeURIComponent(reference.id)}/artifact/markdown`,{cache:'no-store'}),fetch(`/api/library/${encodeURIComponent(reference.id)}/chirp`,{cache:'no-store'})]).then(async([textResponse,statusResponse])=>{if(!textResponse.ok)throw new Error('Extracted text is required before rendering narration.');source=await textResponse.text();status=await statusResponse.json();if(!statusResponse.ok||!status.configured)throw new Error(status.error||'Google Chirp is not configured.');renderVoices();}).catch((error)=>{note.textContent=error instanceof Error?error.message:'Google Chirp status is unavailable.';submit.disabled=true;});
    form.onsubmit=(event)=>{event.preventDefault();const selectedLanguage=language.value,selectedVoice=voice.value;dialog.close();const activityId=`chirp-narration-${reference.id}`;updateActivity(activityId,{state:'working',referenceId:reference.id,message:`${reference.title} · preparing Google Chirp narration`});setNarrationProgress(`Google Chirp · ${reference.title}`,0);setSaveState('rendering Google Chirp narration…','saving');void readAloud.renderChirpNarration(reference.id,selectedLanguage,selectedVoice,(message,progress)=>{updateActivity(activityId,{state:'working',referenceId:reference.id,message:`${reference.title} · ${message}`});setNarrationProgress(`Google Chirp · ${reference.title}`,progress??0);setSaveState(message,'saving');}).then((segments)=>{reference.hasChirpNarration=true;renderTree(search.value);updateActivity(activityId,{state:'complete',referenceId:reference.id,message:`${reference.title} · ${segments} Chirp OGG ${segments===1?'segment':'segments'} ready`});setNarrationProgress(`Google Chirp · ${reference.title}`,100,'complete');setSaveState('Google Chirp narration ready');}).catch((error)=>{const message=error instanceof Error?error.message:'Chirp narration failed';updateActivity(activityId,{state:'error',referenceId:reference.id,message:`${reference.title} · ${message}`});setNarrationProgress(`Google Chirp · ${message}`,0,'error');setSaveState(message,'error');});};
  };
  const eraseChirpNarrations = async (ids:string[]) => {
    setSaveState('erasing Google Chirp narration…','saving');let erased=0;
    for(const id of ids){const response=await fetch(`/api/library/${encodeURIComponent(id)}/narration?provider=chirp`,{method:'DELETE'});const result=await response.json().catch(()=>({}));if(!response.ok){setSaveState(result.error||'Chirp narration could not be erased','error');continue;}const reference=references.get(id);if(reference)reference.hasChirpNarration=false;erased+=1;}
    renderTree(search.value);setSaveState(`${erased} Google Chirp ${erased===1?'narration':'narrations'} erased`);
  };
  type WasabiCandidate = { key:string; filename:string; path:string; sizeBytes:number; score:number };
  type WasabiCandidateSearch = { candidates:WasabiCandidate[]; expected?:string; folder?:string; root?:string; scanned:number };
  type WasabiBrowser = { path:string; root:string; directories:Array<{name:string;path:string}>;files:WasabiCandidate[];truncated:boolean };
  const findWasabiCandidates = async (referenceId:string):Promise<WasabiCandidateSearch> => {
    const query=new URLSearchParams();if(activeLibrary)query.set('libraryId',activeLibrary);const suffix=query.size?`?${query}`:'';
    const response = await fetch(`/api/library/${referenceId}/candidates${suffix}`, { cache:'no-store' });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Candidate search failed');
    return { candidates:Array.isArray(result.candidates) ? result.candidates : [], expected:result.expected, folder:result.folder, root:result.root, scanned:Number(result.scanned || 0) };
  };
  const browseWasabi = async (referenceId:string,path?:string):Promise<WasabiBrowser> => {
    const query=new URLSearchParams({mode:'browse'});if(path!==undefined)query.set('path',path);if(activeLibrary)query.set('libraryId',activeLibrary);
    const response=await fetch(`/api/library/${referenceId}/candidates?${query}`,{cache:'no-store'});const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||'Wasabi folder could not be opened.');
    return {path:String(result.path||''),root:String(result.root||''),directories:Array.isArray(result.directories)?result.directories:[],files:Array.isArray(result.files)?result.files:[],truncated:Boolean(result.truncated)};
  };
  type WasabiReplacementResult={reference?:any;replaced?:Array<{key:string;filename:string;provider:string}>;sanitizePaths?:string[]};
  const linkWasabiCandidate = async (referenceId:string,candidate:WasabiCandidate,options:{deferRender?:boolean;follow?:boolean}={}) => {
    const linked = await fetch(`/api/library/${referenceId}/candidates`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ key:candidate.key }) });
    const linkedResult = await linked.json().catch(() => ({})) as WasabiReplacementResult&{error?:string};
    if (!linked.ok) throw new Error(linkedResult.error || 'Candidate could not be linked.');
    const next = rowFromCatalogReference(linkedResult.reference);
    if (options.deferRender) {
      const current=references.get(next.id);if(current)Object.assign(current,next);else{payload.references.unshift(next);references.set(next.id,next);}committed.set(next.id,{...(references.get(next.id) as ReferenceRow)});
    } else upsertRow(next);
    updateActivity(`candidate-${referenceId}`, { state:options.follow===false?'complete':'working', referenceId, message:options.follow===false?`${candidate.filename} · linked; extraction queued`:`${candidate.filename} · linked; extracting text and structure` });
    if(options.follow!==false)void followPipeline(referenceId, `candidate-${referenceId}`, candidate.filename);
    return {...linkedResult,reference:next};
  };
  const reviewWasabiReplacement=(result:WasabiReplacementResult,title:string)=>{
    if(!result.replaced?.length)return;
    orphanCount=null;renderTree(search.value);
    void openWasabiOrphanDialog({paths:result.sanitizePaths,title:`Replaced file · ${title}`,report:(message,kind)=>setSaveState(message,kind==='error'?'error':kind==='saving'?'saving':'ready')});
  };
  const searchForCandidate = async (referenceId: string) => {
    const reference = references.get(referenceId); if (!reference) return;
    const dialog = dialogShell(`Search Candidate · ${reference.title}`); dialog.classList.add('candidate-dialog');
    const body = document.createElement('div'); body.className = 'candidate-search';
    const tools=document.createElement('div');tools.className='candidate-tools';const filter=document.createElement('input');filter.type='search';filter.placeholder='Filter filenames or paths…';filter.autocomplete='off';filter.setAttribute('aria-label','Filter Wasabi candidates');const browseButton=document.createElement('button');browseButton.type='button';browseButton.className='quiet';browseButton.textContent='Browse Wasabi';tools.append(filter,browseButton);
    const status = document.createElement('p'); status.textContent = 'Locating the item folder…';const crumbs=document.createElement('nav');crumbs.className='candidate-breadcrumbs';crumbs.hidden=true;const list = document.createElement('div'); list.className = 'candidate-list';body.append(tools,status,crumbs,list); dialog.appendChild(body);
    setSaveState('searching Wasabi candidates…', 'saving');
    let searchResult:WasabiCandidateSearch|undefined,browser:WasabiBrowser|undefined,mode:'candidates'|'browse'='candidates';
    const link=async(candidate:WasabiCandidate,row:HTMLButtonElement)=>{row.disabled=true;status.textContent=`Linking ${candidate.filename} without copying…`;try{const replacement=await linkWasabiCandidate(referenceId,candidate);dialog.close();setSaveState('existing Wasabi object linked; extraction queued');reviewWasabiReplacement(replacement,reference.title);}catch(error){row.disabled=false;status.textContent=error instanceof Error?error.message:'Candidate could not be linked.';}};
    const matching=(candidate:WasabiCandidate,query:string)=>!query||`${candidate.filename} ${candidate.path}`.toLowerCase().includes(query);
    const renderCandidates=()=>{
      mode='candidates';crumbs.hidden=true;browseButton.textContent='Browse Wasabi';list.replaceChildren();const query=filter.value.trim().toLowerCase();const candidates=(searchResult?.candidates||[]).filter((candidate)=>matching(candidate,query));
      status.textContent=searchResult?.expected?`Expected: ${searchResult.expected} · searched only inside ${searchResult.folder||'/'} · ${searchResult.scanned} objects inspected`:`Folder: ${searchResult?.folder||'/'} · ${searchResult?.scanned||0} objects inspected`;
      if(!candidates.length){const empty=document.createElement('p');empty.className='candidate-empty';empty.textContent=query?'No candidate matches this filter.':'No plausible candidate was found in this item folder. Browse Wasabi to link an existing object directly.';list.appendChild(empty);}
      candidates.forEach((candidate)=>{const row=document.createElement('button');row.type='button';row.className='candidate-option';row.title='Link this existing object without copying it';const score=document.createElement('i');score.textContent=String(candidate.score);const copy=document.createElement('span');const name=document.createElement('strong');name.textContent=candidate.filename;const path=document.createElement('small');path.textContent=`${candidate.path} · ${Math.max(1,Math.round(candidate.sizeBytes/1024))} KB`;copy.append(name,path);row.append(score,copy);row.onclick=()=>void link(candidate,row);list.appendChild(row);});
    };
    const renderBrowser=()=>{
      if(!browser)return;mode='browse';crumbs.hidden=false;browseButton.textContent='Back to candidates';list.replaceChildren();crumbs.replaceChildren();const root=document.createElement('button');root.type='button';root.textContent='ROOT';root.onclick=()=>void openFolder('');crumbs.appendChild(root);let accumulated='';browser.path.split('/').filter(Boolean).forEach((segment)=>{const slash=document.createElement('span');slash.textContent='/';accumulated=accumulated?`${accumulated}/${segment}`:segment;const target=accumulated;const button=document.createElement('button');button.type='button';button.textContent=segment;button.onclick=()=>void openFolder(target);crumbs.append(slash,button);});
      const query=filter.value.trim().toLowerCase();const directories=browser.directories.filter((item)=>!query||`${item.name} ${item.path}`.toLowerCase().includes(query));const files=browser.files.filter((item)=>matching(item,query));status.textContent=`${browser.root}/${browser.path}${browser.truncated?' · first 1,000 entries':''} · choose a file to link it without copying`;
      directories.forEach((directory)=>{const row=document.createElement('button');row.type='button';row.className='candidate-option candidate-folder-option';const icon=document.createElement('i');icon.textContent='DIR';const copy=document.createElement('span');const name=document.createElement('strong');name.textContent=directory.name;const path=document.createElement('small');path.textContent=directory.path;copy.append(name,path);row.append(icon,copy);row.onclick=()=>void openFolder(directory.path);list.appendChild(row);});
      files.forEach((candidate)=>{const row=document.createElement('button');row.type='button';row.className='candidate-option';row.title='Link existing object · no copy';const icon=document.createElement('i');icon.textContent='LINK';const copy=document.createElement('span');const name=document.createElement('strong');name.textContent=candidate.filename;const path=document.createElement('small');path.textContent=`${candidate.path} · ${Math.max(1,Math.round(candidate.sizeBytes/1024))} KB`;copy.append(name,path);row.append(icon,copy);row.onclick=()=>void link(candidate,row);list.appendChild(row);});
      if(!directories.length&&!files.length){const empty=document.createElement('p');empty.className='candidate-empty';empty.textContent=query?'Nothing in this folder matches the filter.':'This Wasabi folder contains no supported documents.';list.appendChild(empty);}
    };
    const openFolder=async(path?:string)=>{status.textContent='Opening Wasabi folder…';list.replaceChildren();try{browser=await browseWasabi(referenceId,path);renderBrowser();}catch(error){status.textContent=error instanceof Error?error.message:'Wasabi folder could not be opened.';}};
    filter.addEventListener('input',()=>mode==='browse'?renderBrowser():renderCandidates());browseButton.onclick=()=>{filter.value='';if(mode==='browse'){renderCandidates();return;}void openFolder(searchResult?.folder);};
    try {
      searchResult = await findWasabiCandidates(referenceId);renderCandidates();
      setSaveState(`${searchResult.candidates.length} candidate${searchResult.candidates.length === 1 ? '' : 's'} found in item folder`);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Candidate search failed'; setSaveState(status.textContent, 'error');
    }
  };
  const searchWasabiForSelection = async (ids:string[],autoSelectFirst:boolean) => {
    const editableIds=[...new Set(ids)].filter((id)=>references.get(id)?.access!=='viewer');
    if(!editableIds.length){setSaveState('select at least one editable item','error');return;}
    if(!autoSelectFirst&&editableIds.length===1){await searchForCandidate(editableIds[0]);return;}
    if(autoSelectFirst){
      let linked=0,missing=0,failed=0;setSaveState(`searching Wasabi for ${editableIds.length} items…`,'saving');
      const replacedPaths:string[]=[];
      for(let index=0;index<editableIds.length;index+=1){const id=editableIds[index];const reference=references.get(id);setSaveState(`Wasabi ${index+1}/${editableIds.length} · ${reference?.title||id}`,'saving');try{const result=await findWasabiCandidates(id);const candidate=result.candidates[0];if(!candidate){missing+=1;continue;}const replacement=await linkWasabiCandidate(id,candidate,{deferRender:true,follow:false});if(replacement.replaced?.length)replacedPaths.push(...(replacement.sanitizePaths||[]));linked+=1;}catch{failed+=1;}}
      refreshTable();renderTree(search.value);setSaveState(`${linked} linked automatically · ${missing} without match${failed?` · ${failed} failed`:''}`,failed?'error':'ready');if(replacedPaths.length)void openWasabiOrphanDialog({paths:[...new Set(replacedPaths)],title:`Replaced files · ${linked} items`,report:(message,kind)=>setSaveState(message,kind==='error'?'error':kind==='saving'?'saving':'ready')});return;
    }
    const dialog=dialogShell(`Wasabi candidates · ${editableIds.length} selected items`);dialog.classList.add('candidate-dialog');const body=document.createElement('div');body.className='candidate-search';const summary=document.createElement('p');summary.textContent='Searching selected items in Wasabi…';body.appendChild(summary);dialog.appendChild(body);let found=0;
    for(let index=0;index<editableIds.length;index+=1){const id=editableIds[index],reference=references.get(id);summary.textContent=`Searching ${index+1} / ${editableIds.length}…`;const section=document.createElement('section');section.className='candidate-batch-item';const heading=document.createElement('h3');setInlineTitle(heading,reference?.title||id);const list=document.createElement('div');list.className='candidate-list';section.append(heading,list);body.appendChild(section);try{const result=await findWasabiCandidates(id);const candidates=result.candidates.slice(0,5);found+=candidates.length;if(!candidates.length){const empty=document.createElement('p');empty.className='candidate-empty';empty.textContent='No plausible candidate found.';list.appendChild(empty);continue;}candidates.forEach((candidate)=>{const row=document.createElement('button');row.type='button';row.className='candidate-option';const score=document.createElement('i');score.textContent=String(candidate.score);const copy=document.createElement('span');const name=document.createElement('strong');name.textContent=candidate.filename;const path=document.createElement('small');path.textContent=candidate.path;copy.append(name,path);row.append(score,copy);row.addEventListener('click',async()=>{list.querySelectorAll<HTMLButtonElement>('button').forEach((button)=>button.disabled=true);try{const replacement=await linkWasabiCandidate(id,candidate);section.dataset.linked='true';setInlineTitle(heading,`${reference?.title||id} · linked`);setSaveState('candidate linked; extraction queued');if(replacement.replaced?.length){dialog.close();reviewWasabiReplacement(replacement,reference?.title||id);}}catch(error){list.querySelectorAll<HTMLButtonElement>('button').forEach((button)=>button.disabled=false);setSaveState(error instanceof Error?error.message:'Candidate could not be linked.','error');}});list.appendChild(row);});}catch(error){const failed=document.createElement('p');failed.className='candidate-empty';failed.textContent=error instanceof Error?error.message:'Candidate search failed';list.appendChild(failed);}}
    summary.textContent=`${found} candidates across ${editableIds.length} selected items`;setSaveState(`${found} candidates found`);
  };
  const duplicateGroupFor = (ids:string[]) => {
    const snapshot=duplicateSnapshot();
    const mapped=ids.map((id)=>snapshot.fingerprints.get(id));
    if(mapped.some((value)=>!value))return [];
    const selectedFingerprints=[...new Set(mapped.filter((value):value is string=>Boolean(value)))];
    if(selectedFingerprints.length!==1)return [];
    const first=selectedFingerprints[0];
    if(!first)return [];
    return snapshot.groups.find(([fingerprint])=>fingerprint===first)?.[1]||[];
  };
  const duplicateRecordScore = (reference:ReferenceRow) =>
    (reference.hasOriginal?100:0)+(reference.hasText?30:0)+(reference.hasStructure?15:0)
    +[reference.title,reference.contributorsDisplay,reference.year,reference.publisher,reference.abstract,reference.language,reference.url,reference.isbn].filter(Boolean).length
    +reference.libraryIds.length;
  const openDuplicateMerge = (ids:string[]) => {
    const group=duplicateGroupFor(ids);
    if(group.length<2){setSaveState('select an item from one duplicate group','error');return;}
    const suggested=[...group].sort((left,right)=>duplicateRecordScore(right)-duplicateRecordScore(left))[0];
    const dialog=dialogShell(`Merge duplicate group · ${group.length} items`);dialog.classList.add('duplicate-merge-dialog');
    const form=document.createElement('form');form.className='duplicate-merge-form';
    const intro=document.createElement('p');intro.textContent='Choose the surviving catalog record. Seshat combines metadata, collections and notes; every distinct stored original remains attached as an alternate file.';
    const list=document.createElement('div');list.className='duplicate-merge-list';
    group.forEach((reference)=>{
      const option=document.createElement('label');option.className='duplicate-merge-option';
      const input=document.createElement('input');input.type='radio';input.name='duplicate-survivor';input.value=reference.id;input.checked=reference.id===suggested.id;
      const copy=document.createElement('span');const title=document.createElement('strong');setInlineTitle(title,reference.title||'Untitled');
      const details=document.createElement('small');details.textContent=[reference.contributorsDisplay,reference.year,reference.type,reference.hasOriginal?reference.filename:'no associated file'].filter(Boolean).join(' · ');
      const location=document.createElement('small');location.className='duplicate-merge-location';location.textContent=`Filed in: ${referenceLocationText(reference)}`;location.title=referenceLocationText(reference);
      copy.append(title,details,location);option.append(input,copy);list.appendChild(option);
    });
    const note=document.createElement('p');note.className='duplicate-merge-note';note.textContent='The other catalog entries disappear after the transaction. Alternate originals are preserved in Wasabi and will be deleted only if the surviving item is later deleted explicitly.';
    const footer=document.createElement('footer');const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();const submit=document.createElement('button');submit.type='submit';submit.className='primary';submit.textContent=`Merge ${group.length} items`;footer.append(cancel,submit);
    form.append(intro,list,note,footer);dialog.appendChild(form);
    form.onsubmit=(event)=>{event.preventDefault();const keepId=new FormData(form).get('duplicate-survivor')?.toString()||'';if(!keepId)return;submit.disabled=true;cancel.disabled=true;setSaveState('merging duplicate group…','saving');void fetch('/api/library/merge',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({keepId,duplicateIds:group.filter((reference)=>reference.id!==keepId).map((reference)=>reference.id)})}).then(async(response)=>{const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Duplicate merge failed');for(const removedId of result.removedIds||[]){api.panels.filter((item)=>item.id.includes(removedId)).forEach((item)=>item.api.close());references.delete(removedId);committed.delete(removedId);selectedReferences.delete(removedId);const index=payload.references.findIndex((item)=>item.id===removedId);if(index>=0)payload.references.splice(index,1);}const next=rowFromCatalogReference(result.reference);upsertRow(next);activeReference=next.id;selectedReferences.clear();selectedReferences.add(next.id);dialog.close();refreshTable();renderTree(search.value);renderProperties(next.id);setSaveState(`${group.length} duplicates merged · files preserved`);}).catch((error)=>{submit.disabled=false;cancel.disabled=false;setSaveState(error instanceof Error?error.message:'Duplicate merge failed','error');});};
  };
  const deleteDuplicateSelection = async (ids:string[]) => {
    const editable=[...new Set(ids)].filter((id)=>references.get(id)?.access==='owner');if(!editable.length)return;
    const confirmed=await confirmAction('Delete duplicate items',`Permanently delete ${editable.length} selected ${editable.length===1?'item':'items'} and every stored file attached to them?`,'Delete items and files');
    if(confirmed)await deleteReferences(editable);
  };
  const caseFixFields=new Set(['title','subtitle','titleaddon','shorttitle','journaltitle','booktitle','maintitle','eventtitle','series','institution','organization','school']);
  const caseFixReferences=async(ids:string[])=>{
    const rows=[...new Set(ids)].map((id)=>references.get(id)).filter((row):row is ReferenceRow=>Boolean(row&&row.access==='owner'));
    if(!rows.length){setSaveState('no editable references selected','error');return;}
    setSaveState(`applying Case Fix to ${rows.length} ${rows.length===1?'item':'items'}…`,'saving');
    let completed=0,failed=0;
    for(const row of rows){
      const previous={...row,contributors:row.contributors.map((person)=>({...person})),bibliographicFields:{...row.bibliographicFields}};
      row.title=fixAllCapsCase(row.title);
      row.contributors=row.contributors.map((person)=>({...person,family:person.family?fixAllCapsCase(person.family):person.family,given:person.given?fixAllCapsCase(person.given):person.given,literal:person.literal?fixAllCapsCase(person.literal):person.literal}));
      row.contributorsDisplay=contributorSummary(row.contributors);
      row.publisher=fixAllCapsCase(row.publisher);
      row.publisherPlace=fixAllCapsCase(row.publisherPlace);
      row.bibliographicFields=Object.fromEntries(Object.entries(row.bibliographicFields).map(([key,value])=>[key,caseFixFields.has(key)?fixAllCapsCase(value):value]));
      try{
        const result=await saveReference(row);
        if(result.reference)upsertRow(rowFromCatalogReference(result.reference));
        if(result.storageRename?.ok===false)failed+=1;else completed+=1;
      }catch(error){Object.assign(row,previous);failed+=1;console.error('[seshat:case-fix]',row.id,error);}
    }
    refreshTable();renderTree(search.value);if(activeReference)renderProperties(activeReference);
    setSaveState(failed?`Case Fix complete · ${completed} updated · ${failed} failed`:`Case Fix complete · ${completed} ${completed===1?'item':'items'} updated`,failed?'error':'ready');
  };
  type YearRepairPreview={id:string;title:string;currentYear:number|null;suggestion:null|{year:number;provider:string;label:string;evidence:string;confidence:number;originalWorkYear:boolean;url?:string};applyByDefault:boolean;searchedExternal:boolean};
  const openYearRepair=async(ids:string[])=>{
    const editable=[...new Set(ids)].filter((id)=>references.get(id)?.access==='owner');if(!editable.length){setSaveState('no editable references selected','error');return;}
    const dialog=dialogShell(`Repair bibliographic year · ${editable.length} ${editable.length===1?'item':'items'}`);dialog.classList.add('year-repair-dialog');
    const body=document.createElement('div');body.className='year-repair-body';const status=document.createElement('p');status.textContent='Inspecting stored dates and bibliographic services…';body.appendChild(status);dialog.appendChild(body);setSaveState('checking bibliographic years…','saving');
    try{
      const response=await fetch('/api/library/years/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ids:editable})});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Year repair preview failed');
      const items=(result.items||[]) as YearRepairPreview[];const proposals=items.filter((item)=>item.suggestion);status.textContent=proposals.length?`${proposals.length} proposed correction${proposals.length===1?'':'s'}. Review the evidence before applying.`:'No supported year corrections were found.';
      const list=document.createElement('div');list.className='year-repair-list';body.appendChild(list);
      items.forEach((item)=>{const row=references.get(item.id);const option=document.createElement('label');option.className='year-repair-option';const input=document.createElement('input');input.type='checkbox';input.value=item.id;input.checked=item.applyByDefault;input.disabled=!item.suggestion||!row;const copy=document.createElement('span');const title=document.createElement('strong');setInlineTitle(title,item.title);const years=document.createElement('b');years.textContent=item.suggestion?`${item.currentYear??'—'} → ${item.suggestion.year}`:`${item.currentYear??'—'} · no verified correction`;copy.append(title,years);if(item.suggestion){const evidence=document.createElement('small');evidence.textContent=`${item.suggestion.label} · ${Math.round(item.suggestion.confidence*100)}% · ${item.suggestion.evidence}`;copy.appendChild(evidence);}else{const evidence=document.createElement('small');evidence.textContent=item.searchedExternal?'No sufficiently reliable external match.':'Stored year is internally consistent; ancient dates are preserved.';copy.appendChild(evidence);}option.append(input,copy);list.appendChild(option);});
      const footer=document.createElement('footer');const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();const apply=document.createElement('button');apply.type='button';apply.className='primary';apply.textContent='Apply selected corrections';apply.disabled=!proposals.length;footer.append(cancel,apply);body.appendChild(footer);
      apply.onclick=async()=>{const selected=new Set([...list.querySelectorAll<HTMLInputElement>('input:checked')].map((input)=>input.value));const chosen=items.filter((item)=>item.suggestion&&selected.has(item.id));if(!chosen.length){setSaveState('select at least one proposed year','error');return;}apply.disabled=true;cancel.disabled=true;let updated=0,failed=0;for(const item of chosen){const row=references.get(item.id);if(!row||!item.suggestion)continue;const previous=row.year;row.year=item.suggestion.year;try{const saved=await saveReference(row);if(saved.reference)upsertRow(rowFromCatalogReference(saved.reference));updated+=1;}catch(error){row.year=previous;failed+=1;console.error('[seshat:year-repair]',row.id,error);}}dialog.close();refreshTable();renderTree(search.value);if(activeReference)renderProperties(activeReference);setSaveState(`Year repair complete · ${updated} updated${failed?` · ${failed} failed`:''}`,failed?'error':'ready');};
      setSaveState(`${proposals.length} year correction${proposals.length===1?'':'s'} proposed`);
    }catch(error){status.textContent=error instanceof Error?error.message:'Year repair preview failed';setSaveState(status.textContent,'error');}
  };
  const moveReferencesToCollection = async (ids:string[],targetLibraryId:string|null,add=false) => {
    const rows=[...new Set(ids)].map((id)=>references.get(id)).filter((reference):reference is ReferenceRow=>reference?.access==='owner');
    if(!rows.length){setSaveState('no editable references selected','error');return;}
    const destination=targetLibraryId?payload.libraries.find((library)=>library.id===targetLibraryId):null;
    setSaveState(`${add?'adding':'moving'} ${rows.length} ${rows.length===1?'item':'items'}${destination?` to ${destination.name}`:' to Inbox'}…`,'saving');
    let completed=0;
    try{
      for(const reference of rows){
        const libraryIds=targetLibraryId?(add?[...new Set([...reference.libraryIds.filter((id)=>!isInboxLibraryId(id)),targetLibraryId])]:[targetLibraryId]):[];
        const response=await fetch(`/api/library/${encodeURIComponent(reference.id)}/libraries`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({libraryIds})});
        const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Could not move reference.');reference.libraryIds=Array.isArray(result.libraryIds)?result.libraryIds:libraryIds;completed+=1;
      }
      refreshTable();renderTree(search.value);syncTreeSelection();
      setSaveState(`${completed} ${completed===1?'item':'items'} ${add?'added':'moved'}${destination?` to ${destination.name}`:' to Inbox'}`);
    }catch(error){refreshTable();renderTree(search.value);syncTreeSelection();setSaveState(`${completed?`${completed} moved · `:''}${error instanceof Error?error.message:'Move failed'}`,'error');}
  };
  const moveDestinationItems=(ids:string[],add=false):ContextMenuItem[]=>{
    const editableIds=ids.filter((id)=>references.get(id)?.access!=='viewer');
    const trees=buildCollectionDestinationTree(payload.libraries.filter((library)=>library.access!=='viewer'&&!isInboxLibraryId(library.id)));
    const makeItem=(node:(typeof trees)[number],path:string[]):ContextMenuItem=>{
      const fullPath=[...path,node.name];
      return{label:node.name,searchText:fullPath.join(' '),checked:Boolean(editableIds.length)&&editableIds.every((id)=>references.get(id)?.libraryIds.includes(node.id)),children:node.children.map((child)=>makeItem(child,fullPath)),action:()=>moveReferencesToCollection(editableIds,node.id,add)};
    };
    return[
      ...(add?[]:[{label:'Inbox / Unfiled',searchText:'Inbox Unfiled remove collections',checked:Boolean(editableIds.length)&&editableIds.every((id)=>isUnfiledReference(references.get(id)!)),action:()=>moveReferencesToCollection(editableIds,null,add)}]),
      ...trees.map((node)=>makeItem(node,[])),
    ];
  };
  const referenceMenuItems = (ids: string[], requestedCollectionId: string | null = activeLibrary) => {
    const editableIds = ids.filter((id) => references.get(id)?.access !== 'viewer');
    const enrichLabel=editableIds.length===1?'Enrich paper with OpenAlex':`Enrich ${editableIds.length} papers with OpenAlex`;
    const collection = requestedCollectionId ? payload.libraries.find((item) => item.id === requestedCollectionId) : undefined;
    const inboxContext = Boolean((requestedCollectionId && isInboxLibraryId(requestedCollectionId))
      || (activeVirtualFolder === 'inbox-audit' && editableIds.length && editableIds.every((id) => isUnfiledReference(references.get(id)!))));
    const auditCandidate = editableIds.length === 1 ? inboxAuditState.byId.get(editableIds[0])?.candidateId : undefined;
    const singleGhostRef = ids.length === 1 ? references.get(ids[0]) : undefined;
    const ghostMeta = singleGhostRef?.ghostSearch || null;
    const ghostBtih = String(ghostMeta?.btih || '').trim();
    const ghostMagnet = (/^[a-fA-F0-9]{40}$/.test(ghostBtih) || /^[A-Z2-7]{32}$/i.test(ghostBtih))
      ? `magnet:?xt=urn:btih:${ghostBtih.toLowerCase()}&dn=${encodeURIComponent(ghostMeta?.torrentName || singleGhostRef?.title || '')}`
      : null;
    const ghostMenuItems: ContextMenuItem[] = ghostMeta ? [
      ...(ghostMeta.md5 ? [
        { label: 'Get single file (Anna’s Archive)', action: () => { window.open(`https://annas-archive.li/md5/${encodeURIComponent(ghostMeta.md5!)}`, '_blank', 'noopener,noreferrer'); } },
        { label: 'Copy MD5 hash', action: async () => { await navigator.clipboard?.writeText(ghostMeta.md5!); setSaveState(`Copied MD5 ${ghostMeta.md5}`); } },
      ] : []),
      ...(ghostMagnet ? [
        { label: 'Copy pack magnet (40+ GB — select single file)', action: async () => { await navigator.clipboard?.writeText(ghostMagnet); setSaveState(`Pack magnet copied — select file ID ${ghostMeta.downloadId || ghostMeta.sourceId}`); } },
      ] : []),
    ] : [];
    const removableIds = requestedCollectionId && !isInboxLibraryId(requestedCollectionId) && collection?.access !== 'viewer'
      ? editableIds.filter((id) => references.get(id)?.libraryIds.includes(requestedCollectionId)) : [];
    return [
    { label: `Merge duplicate group…`, disabled: duplicateGroupFor(editableIds).length < 2, action: () => openDuplicateMerge(editableIds) },
    ...ghostMenuItems,
    ...(auditCandidate ? [{ label: 'Locate possible Zotero match', action: () => locateReference(auditCandidate) }] : []),
    { label: `Move selected item${editableIds.length===1?'':`s (${editableIds.length})`}…`, disabled:!editableIds.length,searchable:true,searchPlaceholder:'Filter collections…',children:moveDestinationItems(editableIds) },
    { label: `Copy selected item${editableIds.length===1?'':`s (${editableIds.length})`}…`, disabled:!editableIds.length,searchable:true,searchPlaceholder:'Filter collections…',children:moveDestinationItems(editableIds,true) },
    { label: 'Edit persons and roles…', disabled: editableIds.length !== 1 || ids.length !== 1, action: () => { const row = references.get(editableIds[0]); if (row) openContributorEditor(row); } },
    { label: `Case Fix${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.length, action: () => caseFixReferences(editableIds) },
    { label: `Repair bibliographic year…${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.length, action: () => openYearRepair(editableIds) },
    { label: `Copy APA citation${ids.length > 1 ? `s (${ids.length})` : ''}`, shortcut:'A', action: () => copyReferences(ids, 'apa') },
    { label: `Copy Better BibTeX${ids.length > 1 ? ` (${ids.length})` : ''}`, shortcut:'B', action: () => copyReferences(ids, 'bibtex') },
    { label: 'Upload associated file…', disabled: editableIds.length !== 1 || ids.length !== 1, action: () => pickAssociatedFile(editableIds[0]) },
    { label: `Search for candidates in Wasabi${editableIds.length > 1 ? ` (${editableIds.length})` : ''}…`, shortcut:'W', disabled: !editableIds.length, action: () => searchWasabiForSelection(editableIds,false) },
    { label: `Link first Wasabi match${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, shortcut:'⇧W', disabled: !editableIds.length, action: () => searchWasabiForSelection(editableIds,true) },
    { label: 'Render Kokoro narration…', disabled: editableIds.length !== 1 || ids.length !== 1 || !references.get(editableIds[0])?.hasText, action: () => { const row=references.get(editableIds[0]);if(row)openKokoroNarration(row); } },
    { label: `Erase Kokoro narration${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.some((id)=>references.get(id)?.hasKokoroNarration), danger: true, action: () => eraseKokoroNarrations(editableIds.filter((id)=>references.get(id)?.hasKokoroNarration)) },
    ...(payload.chirpEnabled ? [
      { label: 'Render Google Chirp narration…', disabled: editableIds.length !== 1 || ids.length !== 1 || !references.get(editableIds[0])?.hasText, action: () => { const row=references.get(editableIds[0]);if(row)openChirpNarration(row); } },
      { label: `Erase Google Chirp narration${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.some((id)=>references.get(id)?.hasChirpNarration), danger: true, action: () => eraseChirpNarrations(editableIds.filter((id)=>references.get(id)?.hasChirpNarration)) },
    ] : []),
    { label: `Extract text & structure${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.length, action: () => runReferenceAction(editableIds, 'extract') },
    { label: `Re-process metadata${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.length, action: () => runReferenceAction(editableIds, 'reprocess-metadata') },
    { label: enrichLabel, disabled: !editableIds.length, action: () => runReferenceAction(editableIds, 'scholarly') },
    { label: `AI summarize${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.length, action: () => runReferenceAction(editableIds, 'summarize') },
    { label: `Extract entities & relationships${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.length, action: () => runReferenceAction(editableIds, 'relate') },
    ...(inboxContext ? [{ label: `Remove from Inbox / file in…${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled:!editableIds.length,searchable:true,searchPlaceholder:'Choose destination collection…',children:moveDestinationItems(editableIds).filter((item)=>item.label!=='Inbox / Unfiled') }] : [{ label: `Remove from collection${removableIds.length > 1 ? ` (${removableIds.length})` : ''}`, disabled: !removableIds.length, action: () => removeReferencesFromCollection(removableIds,requestedCollectionId) }]),
    { label: `Delete item and files${editableIds.length > 1 ? ` (${editableIds.length})` : ''}`, disabled: !editableIds.length, danger: true, action: () => activeVirtualFolder==='duplicates'?deleteDuplicateSelection(editableIds):deleteReferences(editableIds) },
    ];
  };

  type MetadataSuggestion<T> = { label: string; detail?: string; value: T };
  let metadataSuggestionSequence = 0;
  const valueSuggestionCache = new Map<string,MetadataSuggestion<string>[]>();
  let contributorSuggestionCache:MetadataSuggestion<Contributor>[]|null=null;
  const invalidateMetadataSuggestions=()=>{valueSuggestionCache.clear();contributorSuggestionCache=null;};
  const attachMetadataSuggestions = <T>(input: HTMLInputElement, host: HTMLElement, getSuggestions: () => MetadataSuggestion<T>[], onSelect: (value: T) => void) => {
    const list = document.createElement('div'); list.className = 'metadata-suggestions'; list.hidden = true; list.id = `metadata-suggestions-${++metadataSuggestionSequence}`; list.setAttribute('role', 'listbox');
    host.classList.add('metadata-autocomplete'); host.appendChild(list);
    input.autocomplete = 'off'; input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false');
    let activeIndex = -1;
    let visible: MetadataSuggestion<T>[] = [];
    const close = () => { visible = []; activeIndex = -1; list.hidden = true; list.replaceChildren(); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const choose = (index: number) => {
      const suggestion = visible[index]; if (!suggestion) return;
      onSelect(suggestion.value); close(); input.focus();
    };
    const paintActive = () => {
      [...list.children].forEach((child, index) => child.classList.toggle('active', index === activeIndex));
      const active = activeIndex >= 0 ? list.children[activeIndex] as HTMLElement | undefined : undefined;
      if (active) input.setAttribute('aria-activedescendant', active.id); else input.removeAttribute('aria-activedescendant');
    };
    const render = () => {
      const query = normalize(input.value); if (!query) { close(); return; }
      visible = getSuggestions().filter((suggestion) => normalize(`${suggestion.label} ${suggestion.detail || ''}`).includes(query))
        .sort((left, right) => Number(normalize(right.label).startsWith(query)) - Number(normalize(left.label).startsWith(query)) || left.label.localeCompare(right.label, undefined, { sensitivity: 'base' }))
        .slice(0, 8);
      list.replaceChildren(); activeIndex = visible.length ? 0 : -1;
      visible.forEach((suggestion, index) => {
        const option = document.createElement('button'); option.type = 'button'; option.id = `${list.id}-${index}`; option.setAttribute('role', 'option'); option.className = 'metadata-suggestion';
        const label = document.createElement('span'); label.textContent = suggestion.label; option.appendChild(label);
        if (suggestion.detail) { const detail = document.createElement('small'); detail.textContent = suggestion.detail; option.appendChild(detail); }
        option.addEventListener('pointerdown', (event) => { event.preventDefault(); choose(index); }); list.appendChild(option);
      });
      list.hidden = !visible.length; input.setAttribute('aria-expanded', String(Boolean(visible.length))); paintActive();
    };
    input.addEventListener('input', render);
    input.addEventListener('focus', render);
    input.addEventListener('keydown', (event) => {
      if (list.hidden || !visible.length) { if (event.key === 'Escape') close(); return; }
      if (event.key === 'ArrowDown') { event.preventDefault(); activeIndex = (activeIndex + 1) % visible.length; paintActive(); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); activeIndex = (activeIndex - 1 + visible.length) % visible.length; paintActive(); }
      else if (event.key === 'Enter') { event.preventDefault(); choose(Math.max(0, activeIndex)); }
      else if (event.key === 'Escape') { event.preventDefault(); close(); }
    });
    input.addEventListener('blur', () => window.setTimeout(close, 90));
  };

  const valueSuggestions = (key: string): MetadataSuggestion<string>[] => {
    const cached=valueSuggestionCache.get(key);if(cached)return cached;
    const values: string[] = [];
    payload.references.forEach((reference) => {
      if (key === 'publisher') values.push(reference.publisher);
      else if (key === 'publisherPlace' || key === 'place') values.push(reference.publisherPlace, reference.bibliographicFields.location, reference.bibliographicFields.venue);
      else if (key === 'language') values.push(reference.language, reference.bibliographicFields.language);
      else if (key === 'publication') values.push(reference.bibliographicFields.journaltitle, reference.bibliographicFields.booktitle, reference.bibliographicFields.maintitle, reference.bibliographicFields.eventtitle);
      else values.push(reference.bibliographicFields[key]);
    });
    const counts = new Map<string, { label: string; count: number }>();
    values.filter(Boolean).forEach((value) => { const id = normalize(value); const current = counts.get(id); if (current) current.count += 1; else counts.set(id, { label: String(value).trim(), count: 1 }); });
    const suggestions=[...counts.values()].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, undefined, { sensitivity: 'base' }))
      .map(({ label, count }) => ({ label, detail: count > 1 ? `${count} items` : undefined, value: label }));
    valueSuggestionCache.set(key,suggestions);return suggestions;
  };

  const contributorSuggestions = (): MetadataSuggestion<Contributor>[] => {
    if(contributorSuggestionCache)return contributorSuggestionCache;
    const people = new Map<string, { person: Contributor; count: number; roles: Set<string> }>();
    payload.references.flatMap((reference) => reference.contributors).forEach((person) => {
      const label = person.literal || [person.family, person.given].filter(Boolean).join(', '); const id = normalize(label); if (!id) return;
      const current = people.get(id); if (current) { current.count += 1; current.roles.add(person.role); }
      else people.set(id, { person: { ...person }, count: 1, roles: new Set([person.role]) });
    });
    contributorSuggestionCache=[...people.values()].sort((left, right) => right.count - left.count).map(({ person, count, roles }) => ({
      label: person.literal || [person.family, person.given].filter(Boolean).join(', '),
      detail: `${[...roles].join(' · ')}${count > 1 ? ` · ${count} items` : ''}`, value: person,
    }));return contributorSuggestionCache;
  };

  const openContributorEditor = (row: ReferenceRow) => {
    type DraftContributor = { role: Contributor['role']; family: string; given: string; literal: string };
    let draft: DraftContributor[] = row.contributors.map((person) => ({
      role: person.role || 'author', family: person.family || '', given: person.given || '', literal: person.literal || '',
    }));
    if (!draft.length) draft.push({ role: 'author', family: '', given: '', literal: '' });
    const dialog = dialogShell(`Persons · ${row.title}`); dialog.classList.add('contributor-dialog');
    const editor = document.createElement('form'); editor.className = 'contributor-editor';
    const guidance = document.createElement('p'); guidance.className = 'contributor-guidance';
    guidance.textContent = 'Keep people structured as family + given. Use Literal for institutions or names that must not be parsed.';
    const list = document.createElement('div'); list.className = 'contributor-list';
    let dragged = -1;
    const render = () => {
      list.replaceChildren();
      draft.forEach((person, index) => {
        const item = document.createElement('div'); item.className = 'contributor-row';
        item.addEventListener('dragstart', () => { dragged = index; item.classList.add('dragging'); });
        item.addEventListener('dragend', () => { dragged = -1; item.classList.remove('dragging'); });
        item.addEventListener('dragover', (event) => event.preventDefault());
        item.addEventListener('drop', (event) => {
          event.preventDefault(); if (dragged < 0 || dragged === index) return;
          const [moved] = draft.splice(dragged, 1); draft.splice(index, 0, moved); render();
        });
        const handle = document.createElement('span'); handle.className = 'contributor-handle'; handle.textContent = '⋮⋮'; handle.title = 'Drag to reorder'; handle.draggable = true;
        const role = document.createElement('select'); role.setAttribute('aria-label', `Role ${index + 1}`);
        CONTRIBUTOR_ROLES.forEach((value) => { const option = document.createElement('option'); option.value = value; option.textContent = PERSON_ROLE_LABELS[value]||value; option.selected = value === person.role; role.appendChild(option); });
        role.addEventListener('change', () => { person.role = role.value as Contributor['role']; });
        const family = document.createElement('input'); family.placeholder = 'Family'; family.value = person.family; family.setAttribute('aria-label', `Family name ${index + 1}`);
        const given = document.createElement('input'); given.placeholder = 'Given'; given.value = person.given; given.setAttribute('aria-label', `Given name ${index + 1}`);
        const literal = document.createElement('input'); literal.placeholder = 'Institution / literal'; literal.value = person.literal; literal.setAttribute('aria-label', `Literal name ${index + 1}`);
        const familyHost = document.createElement('div'); const givenHost = document.createElement('div'); const literalHost = document.createElement('div'); familyHost.appendChild(family); givenHost.appendChild(given); literalHost.appendChild(literal);
        const syncMode = () => { item.classList.toggle('is-literal', Boolean(literal.value.trim())); };
        family.addEventListener('input', () => { person.family = family.value; }); given.addEventListener('input', () => { person.given = given.value; });
        literal.addEventListener('input', () => { person.literal = literal.value; syncMode(); }); syncMode();
        const selectPerson = (selected: Contributor) => {
          person.family = selected.literal ? '' : selected.family || ''; person.given = selected.literal ? '' : selected.given || ''; person.literal = selected.literal || '';
          family.value = person.family; given.value = person.given; literal.value = person.literal; syncMode();
        };
        attachMetadataSuggestions(family, familyHost, contributorSuggestions, selectPerson);
        attachMetadataSuggestions(given, givenHost, contributorSuggestions, selectPerson);
        attachMetadataSuggestions(literal, literalHost, contributorSuggestions, selectPerson);
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'contributor-remove'; remove.textContent = '×'; remove.title = 'Remove contributor';
        remove.addEventListener('click', () => { draft.splice(index, 1); render(); });
        item.append(handle, role, familyHost, givenHost, literalHost, remove); list.appendChild(item);
      });
    };
    render();
    const pasteDetails = document.createElement('details'); pasteDetails.className = 'contributor-paste';
    const pasteSummary = document.createElement('summary'); pasteSummary.textContent = 'Paste multiple names';
    const pasteArea = document.createElement('textarea'); pasteArea.rows = 4; pasteArea.placeholder = 'One per line, preferably: Family, Given';
    const pasteButton = document.createElement('button'); pasteButton.type = 'button'; pasteButton.textContent = 'Add pasted names';
    pasteButton.addEventListener('click', () => {
      const parsed = pasteArea.value.split(/[\n;]+/).map((value) => normalizeContributor(value)).filter((value): value is Contributor => Boolean(value));
      draft.push(...parsed.map((person) => ({ role: person.role, family: person.family || '', given: person.given || '', literal: person.literal || '' })));
      pasteArea.value = ''; pasteDetails.open = false; render();
    });
    pasteDetails.append(pasteSummary, pasteArea, pasteButton);
    const footer = document.createElement('footer');
    const add = document.createElement('button'); add.type = 'button'; add.textContent = '+ Person';
    add.addEventListener('click', () => { draft.push({ role: 'author', family: '', given: '', literal: '' }); render(); list.lastElementChild?.scrollIntoView({ block: 'nearest' }); });
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel'; cancel.addEventListener('click', () => dialog.close());
    const save = document.createElement('button'); save.type = 'submit'; save.className = 'primary'; save.textContent = 'Save persons';
    footer.append(add, cancel, save); editor.append(guidance, list, pasteDetails, footer); dialog.appendChild(editor);
    editor.addEventListener('submit', async (event) => {
      event.preventDefault();
      const next = normalizeContributors(draft);
      const previous = row.contributors; row.contributors = next; row.contributorsDisplay = contributorSummary(next);
      refreshTable(); renderTree(search.value); save.disabled = true; save.textContent = 'Saving…';
      try { await saveReference(row); dialog.close(); }
      catch (error) {
        row.contributors = previous; row.contributorsDisplay = contributorSummary(previous); refreshTable(); renderTree(search.value);
        save.disabled = false; save.textContent = 'Save persons'; setSaveState(error instanceof Error ? error.message : 'Save failed', 'error');
      }
    });
  };

  let cleanupCatalogThemeListener: (() => void) | null = null;

  const mountCatalog = (element: HTMLElement) => {
    if (catalogTable || !element.isConnected) return;
    if (cleanupCatalogThemeListener) cleanupCatalogThemeListener();

    element.classList.add('vcat-pod');
    const filterBar = document.createElement('div'); filterBar.className = 'catalog-filter-bar';
    const filter = document.createElement('input'); filter.type = 'search'; filter.autocomplete = 'off'; filter.value = catalogQuery;
    filter.placeholder = 'Filter catalog…'; filter.setAttribute('aria-label', 'Live filter catalog');
    catalogFilterStatus = document.createElement('span');

    const gallerySortWrap = document.createElement('div');
    gallerySortWrap.className = 'catalog-sort-wrap';
    gallerySortWrap.hidden = catalogViewMode !== 'gallery';

    const gallerySortTriggerId = 'catalog-gallery-sort-trigger';
    const gallerySortMenuId = 'catalog-gallery-sort-menu';
    const gallerySortTrigger = document.createElement('button');
    gallerySortTrigger.id = gallerySortTriggerId;
    gallerySortTrigger.type = 'button';
    gallerySortTrigger.className = 'catalog-sort-trigger';
    gallerySortTrigger.setAttribute('aria-haspopup', 'menu');
    gallerySortTrigger.setAttribute('aria-expanded', 'false');
    if ('commandForElement' in HTMLButtonElement.prototype) {
      gallerySortTrigger.setAttribute('commandfor', gallerySortMenuId);
      gallerySortTrigger.setAttribute('command', 'toggle-popover');
    } else {
      gallerySortTrigger.setAttribute('popovertarget', gallerySortMenuId);
    }

    const gallerySortPopover = document.createElement('div');
    gallerySortPopover.id = gallerySortMenuId;
    gallerySortPopover.className = 'catalog-sort-popover';
    gallerySortPopover.setAttribute('popover', 'auto');

    const gallerySortMenu = document.createElement('div');
    gallerySortMenu.className = 'catalog-sort-menu';
    gallerySortMenu.setAttribute('focusgroup', 'menu nomemory');
    gallerySortMenu.setAttribute('aria-labelledby', gallerySortTriggerId);
    gallerySortPopover.append(gallerySortMenu);
    gallerySortWrap.append(gallerySortTrigger, gallerySortPopover);

    const viewSwitch = document.createElement('div');
    viewSwitch.className = 'catalog-view-switch';
    viewSwitch.setAttribute('role', 'group');
    viewSwitch.setAttribute('aria-label', 'Catalog view');
    const listViewBtn = document.createElement('button');
    listViewBtn.type = 'button';
    listViewBtn.className = 'pod-icon-btn';
    listViewBtn.title = 'Table view';
    listViewBtn.setAttribute('aria-label', 'Table view');
    listViewBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
    const galleryViewBtn = document.createElement('button');
    galleryViewBtn.type = 'button';
    galleryViewBtn.className = 'pod-icon-btn';
    galleryViewBtn.title = 'Cover gallery view (48 per page)';
    galleryViewBtn.setAttribute('aria-label', 'Cover gallery view');
    galleryViewBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="8" rx="1"/><rect x="14" y="3" width="7" height="8" rx="1"/><rect x="3" y="13" width="7" height="8" rx="1"/><rect x="14" y="13" width="7" height="8" rx="1"/></svg>';
    viewSwitch.append(listViewBtn, galleryViewBtn);

    const catalogControls = document.createElement('div');
    catalogControls.className = 'catalog-view-controls';
    catalogControls.append(gallerySortWrap, viewSwitch);

    const tableHost = document.createElement('div'); tableHost.className = 'catalog-table-host';
    const galleryHost = document.createElement('div'); galleryHost.className = 'catalog-gallery-host'; galleryHost.hidden = true;
    filterBar.append(filter, catalogFilterStatus, catalogControls); element.append(filterBar, tableHost, galleryHost);

    catalogGallery = createCatalogGallery<ReferenceRow>({
      host: galleryHost,
      pageSize: 48,
      isSelected: (id) => selectedReferences.has(id),
      onSelect: (row, event) => {
        if (event.metaKey || event.ctrlKey) {
          if (selectedReferences.has(row.id)) selectedReferences.delete(row.id);
          else selectedReferences.add(row.id);
        } else {
          selectedReferences.clear();
          selectedReferences.add(row.id);
        }
        activeReference = row.id;
        renderProperties(row.id);
        syncTreeSelection();
        catalogGallery?.syncSelection();
        setSaveState(`${selectedReferences.size} selected`);
      },
      onOpen: (row, event) => {
        controller.openDocument(row.id, event.altKey);
      },
      onContextMenu: (row, event) => {
        event.preventDefault();
        if (!selectedReferences.has(row.id)) {
          selectedReferences.clear();
          selectedReferences.add(row.id);
          activeReference = row.id;
          catalogGallery?.syncSelection();
        }
        const ids = selectedIds();
        if (ids.length) openContextMenu(event, referenceMenuItems(ids));
      },
    });

    syncCatalogViewMode = () => {
      const isGallery = catalogViewMode === 'gallery';
      tableHost.hidden = isGallery;
      galleryHost.hidden = !isGallery;
      gallerySortWrap.hidden = !isGallery;
      if (!isGallery && gallerySortPopover.matches(':popover-open')) gallerySortPopover.hidePopover();
      listViewBtn.classList.toggle('is-active', !isGallery);
      galleryViewBtn.classList.toggle('is-active', isGallery);
      listViewBtn.setAttribute('aria-pressed', String(!isGallery));
      galleryViewBtn.setAttribute('aria-pressed', String(isGallery));
      if (isGallery) catalogGallery?.setItems(getSortedCatalogRows(), false);
    };

    const setCatalogView = (next: 'list' | 'gallery') => {
      if (catalogViewMode === next) return;
      catalogViewMode = next;
      localStorage.setItem('seshat.catalog.view.v1', next);
      syncCatalogViewMode?.();
    };
    listViewBtn.addEventListener('click', () => setCatalogView('list'));
    galleryViewBtn.addEventListener('click', () => setCatalogView('gallery'));

    let filterTimer = 0;
    filter.addEventListener('input', () => {
      catalogQuery = filter.value;
      window.clearTimeout(filterTimer);
      filterTimer = window.setTimeout(() => { refreshTable(); }, 120);
    });

    cleanupCatalogThemeListener = () => {
      window.clearTimeout(filterTimer);
      catalogGallery?.destroy();
      catalogGallery = null;
      getSortedCatalogRows = () => visibleCatalogRows;
      syncCatalogViewMode = null;
      cleanupCatalogThemeListener = null;
    };

    const coreColumns: VirtualCatalogColumn<ReferenceRow>[] = [
      {
        key: 'title', title: 'Title', group: 'Identity', width: 320, defaultVisible: true, editableProp: 'title',
        className: 'vcat-title-cell',
        getValue: (row) => plainInlineTitle(row.title),
        renderCell: (cell, row) => { setInlineTitle(cell, row.title); cell.title = plainInlineTitle(row.title); },
      },
      {
        key: 'persons', title: 'Persons', group: 'Persons', width: 230, defaultVisible: true, readOnly: true,
        className: 'contributors-cell',
        getValue: (row) => row.contributorsDisplay || '',
      },
      {
        key: 'filedIn', title: 'Filed in', group: 'System', width: 240, defaultVisible: false, readOnly: true,
        className: 'filed-in-cell',
        getValue: (row) => referenceLocationText(row),
      },
      {
        key: 'inboxAudit', title: 'Audit', group: 'System', width: 240, defaultVisible: false, readOnly: true,
        className: 'inbox-audit-cell',
        getValue: (row) => inboxAuditState.byId.get(row.id)?.label || '',
        renderCell: (cell, row) => {
          const audit = inboxAuditState.byId.get(row.id);
          cell.textContent = audit?.label || '';
          cell.title = audit?.candidateTitle ? `${audit.label} · ${audit.candidateTitle}` : audit?.label || '';
          cell.dataset.auditKind = audit?.kind || '';
        },
      },
      {
        key: 'year', title: 'Year', group: 'Date', width: 68, defaultVisible: true, editableProp: 'year',
        getValue: (row) => String(row.year ?? ''),
        getSortValue: (row) => Number(row.year) || Number.NaN,
      },
      {
        key: 'entryType', title: 'Type', group: 'Identity', width: 120, defaultVisible: true, editableProp: 'type',
        dropdownOptions: BIBLATEX_ENTRY_TYPE_VALUES,
        getValue: (row) => row.type || '',
      },
      { key: 'publisher', title: 'Publisher', group: 'Publication', width: 190, defaultVisible: true, editableProp: 'publisher', getValue: (row) => row.publisher || '' },
      { key: 'location', title: 'Location', group: 'Publication', width: 130, defaultVisible: true, editableProp: 'publisherPlace', getValue: (row) => row.publisherPlace || '' },
      { key: 'url', title: 'URL', group: 'Access', width: 220, defaultVisible: true, editableProp: 'url', getValue: (row) => row.url || '' },
      { key: 'isbn', title: 'ISBN', group: 'Identifiers', width: 140, defaultVisible: true, editableProp: 'isbn', getValue: (row) => row.isbn || '' },
      { key: 'language', title: 'Language', group: 'Description', width: 84, defaultVisible: true, editableProp: 'language', getValue: (row) => row.language || '' },
      { key: 'tags', title: 'Tags', group: 'Description', width: 170, defaultVisible: true, editableProp: 'tags', getValue: (row) => row.tags || '' },
      { key: 'citeKey', title: 'Citekey', group: 'Identity', width: 150, defaultVisible: true, editableProp: 'citeKey', getValue: (row) => row.citeKey || '' },
      {
        key: 'dateAdded', title: 'Date added', group: 'System', width: 165, defaultVisible: true, readOnly: true,
        getValue: (row) => row.dateAdded || '',
        getSortValue: (row) => { const ts = Date.parse(row.dateAdded || ''); return Number.isFinite(ts) ? ts : Number.NaN; },
      },
      {
        key: 'lastReadAt', title: 'Last read', group: 'System', width: 170, defaultVisible: false, readOnly: true,
        className: 'last-read-cell',
        getValue: (row) => { const ts = lastReadTimestamp(row.lastReadAt); return ts ? new Date(ts).toLocaleString() : ''; },
        getSortValue: (row) => lastReadTimestamp(row.lastReadAt),
      },
      { key: 'abstract', title: 'Abstract', group: 'Description', width: 280, defaultVisible: true, editableProp: 'abstract', getValue: (row) => row.abstract || '' },
      {
        key: 'fileType', title: 'File', group: 'System', width: 66, defaultVisible: true, readOnly: true,
        getValue: (row) => row.fileType || '',
        renderCell: (cell, row) => {
          cell.textContent = row.fileType || '—';
          cell.classList.toggle('file-needs-ocr', Boolean(row.needsOcr));
          cell.title = row.needsOcr ? 'PDF needs OCR or usable extracted text' : row.hasOriginal ? 'Associated file available' : 'No associated file';
        },
      },
      {
        key: 'status', title: 'State', group: 'System', width: 112, defaultVisible: true, readOnly: true,
        getValue: (row) => row.status || '',
        renderCell: (cell, row) => {
          cell.textContent = row.status || '';
          cell.dataset.state = String(row.status || '').replaceAll(' ', '-');
        },
      },
    ];
    const coreFieldKeys = new Set(['title', 'year', 'publisher', 'location', 'url', 'isbn', 'language', 'abstract']);
    const extendedColumns: VirtualCatalogColumn<ReferenceRow>[] = BIBLATEX_FIELD_OPTIONS
      .filter((field) => !('core' in field) && !coreFieldKeys.has(field.key))
      .map((field) => ({
        key: `biblatex:${field.key}`,
        title: field.label,
        group: field.group,
        width: ['note', 'annotation'].includes(field.key) ? 260 : 160,
        defaultVisible: false,
        editableProp: `bibliographicFields.${field.key}`,
        getValue: (row) => row.bibliographicFields?.[field.key] || '',
      }));
    const catalogColumns = [...coreColumns, ...extendedColumns];
    const catalogColumnsByKey = new Map(catalogColumns.map((col) => [col.key, col]));

    getSortedCatalogRows = () => {
      if (!catalogSort.key || !catalogSort.dir) return visibleCatalogRows;
      const col = catalogColumnsByKey.get(catalogSort.key);
      return sortCatalogRows(visibleCatalogRows, col, catalogSort.dir);
    };

    const GALLERY_SORT_PRESETS: Array<{ key: string | null; label: string; defaultDir?: 'asc' | 'desc' }> = [
      { key: null, label: 'Default' },
      { key: 'dateAdded', label: 'Date added', defaultDir: 'desc' },
      { key: 'title', label: 'Title', defaultDir: 'asc' },
      { key: 'persons', label: 'Persons', defaultDir: 'asc' },
      { key: 'year', label: 'Year', defaultDir: 'desc' },
      { key: 'lastReadAt', label: 'Last read', defaultDir: 'desc' },
      { key: 'entryType', label: 'Type', defaultDir: 'asc' },
    ];
    const galleryPresetKeys = new Set(GALLERY_SORT_PRESETS.map((preset) => preset.key));

    const saveCatalogSort = (next: CatalogSortState) => {
      if (next.key && next.dir) {
        localStorage.setItem('seshat.catalog.sort.v1', JSON.stringify(next));
      } else {
        localStorage.removeItem('seshat.catalog.sort.v1');
      }
    };

    const renderGallerySortUi = () => {
      const activeCol = catalogSort.key ? catalogColumnsByKey.get(catalogSort.key) : undefined;
      const activeLabel = activeCol?.title || 'Default';
      const dirArrow = catalogSort.key && catalogSort.dir ? (catalogSort.dir === 'asc' ? '↑' : '↓') : '';

      const prefix = document.createElement('span');
      prefix.className = 'catalog-sort-prefix';
      prefix.textContent = 'Order';
      const value = document.createElement('span');
      value.className = 'catalog-sort-value';
      value.textContent = dirArrow ? `${activeLabel} ${dirArrow}` : activeLabel;
      const caret = document.createElement('span');
      caret.className = 'catalog-sort-caret';
      caret.setAttribute('aria-hidden', 'true');
      caret.textContent = '▾';
      gallerySortTrigger.replaceChildren(prefix, value, caret);
      gallerySortTrigger.title = dirArrow ? `Order by ${activeLabel} (${catalogSort.dir})` : 'Order gallery';

      const fieldGroup = document.createElement('div');
      fieldGroup.setAttribute('role', 'group');
      fieldGroup.setAttribute('aria-label', 'Order by field');

      const options = [...GALLERY_SORT_PRESETS];
      if (catalogSort.key && !galleryPresetKeys.has(catalogSort.key) && activeCol) {
        options.push({ key: activeCol.key, label: activeCol.title, defaultDir: 'asc' });
      }

      for (const opt of options) {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitemradio');
        const checked = (catalogSort.key ?? null) === opt.key;
        item.setAttribute('aria-checked', String(checked));
        const text = document.createElement('span');
        text.textContent = opt.label;
        item.append(text);
        if (checked && opt.key && catalogSort.dir) {
          const hint = document.createElement('span');
          hint.className = 'hint';
          hint.setAttribute('aria-hidden', 'true');
          hint.textContent = catalogSort.dir === 'asc' ? '↑' : '↓';
          item.append(hint);
        }
        item.addEventListener('click', () => {
          if (opt.key === null) {
            applyCatalogSort({ key: null, dir: null }, 'gallery');
          } else if (catalogSort.key === opt.key) {
            applyCatalogSort({ key: opt.key, dir: catalogSort.dir === 'asc' ? 'desc' : 'asc' }, 'gallery');
          } else {
            applyCatalogSort({ key: opt.key, dir: opt.defaultDir || 'asc' }, 'gallery');
          }
          if (gallerySortPopover.matches(':popover-open')) gallerySortPopover.hidePopover();
        });
        fieldGroup.append(item);
      }

      const sep = document.createElement('hr');
      sep.setAttribute('aria-hidden', 'true');

      const dirGroup = document.createElement('div');
      dirGroup.setAttribute('role', 'group');
      dirGroup.setAttribute('aria-label', 'Order direction');
      const hasActiveField = Boolean(catalogSort.key);
      for (const dirOpt of [
        { dir: 'asc' as const, label: 'Ascending', arrow: '↑' },
        { dir: 'desc' as const, label: 'Descending', arrow: '↓' },
      ]) {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitemradio');
        item.disabled = !hasActiveField;
        item.setAttribute('aria-checked', String(hasActiveField && catalogSort.dir === dirOpt.dir));
        const text = document.createElement('span');
        text.textContent = dirOpt.label;
        const hint = document.createElement('span');
        hint.className = 'hint';
        hint.setAttribute('aria-hidden', 'true');
        hint.textContent = dirOpt.arrow;
        item.append(text, hint);
        item.addEventListener('click', () => {
          if (!catalogSort.key) return;
          applyCatalogSort({ key: catalogSort.key, dir: dirOpt.dir }, 'gallery');
          if (gallerySortPopover.matches(':popover-open')) gallerySortPopover.hidePopover();
        });
        dirGroup.append(item);
      }

      gallerySortMenu.replaceChildren(fieldGroup, sep, dirGroup);
    };

    const applyCatalogSort = (next: CatalogSortState, source: 'table' | 'gallery') => {
      catalogSort = next.key && next.dir ? { key: next.key, dir: next.dir } : { key: null, dir: null };
      saveCatalogSort(catalogSort);
      if (source !== 'table') catalogTable?.setSort(catalogSort);
      renderGallerySortUi();
      if (catalogViewMode === 'gallery') catalogGallery?.setItems(getSortedCatalogRows(), true);
    };

    let enterSortMenuOnOpen = false;
    let pointerOpenedSortMenu = false;
    gallerySortTrigger.addEventListener('pointerdown', () => { pointerOpenedSortMenu = true; });
    gallerySortTrigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        enterSortMenuOnOpen = true;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          if (!gallerySortPopover.matches(':popover-open')) gallerySortTrigger.click();
          else gallerySortMenu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
        }
      }
    });
    gallerySortPopover.addEventListener('toggle', (event) => {
      const open = (event as ToggleEvent).newState === 'open';
      gallerySortTrigger.setAttribute('aria-expanded', String(open));
      if (open) {
        if (!CSS.supports('position-area', 'block-end')) {
          const rect = gallerySortTrigger.getBoundingClientRect();
          const menuRect = gallerySortPopover.getBoundingClientRect();
          const left = Math.max(8, Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - 8));
          const top = rect.bottom + 4 + menuRect.height > window.innerHeight
            ? Math.max(8, rect.top - menuRect.height - 4)
            : rect.bottom + 4;
          gallerySortPopover.style.left = `${left}px`;
          gallerySortPopover.style.top = `${top}px`;
        }
        if (enterSortMenuOnOpen && !pointerOpenedSortMenu) {
          gallerySortMenu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
        }
      }
      enterSortMenuOnOpen = false;
      pointerOpenedSortMenu = false;
    });
    if (!('focusGroup' in HTMLElement.prototype)) {
      gallerySortMenu.setAttribute('role', 'menu');
      gallerySortMenu.addEventListener('keydown', (event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const items = [...gallerySortMenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        if (!items.length) return;
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0
          : event.key === 'End' ? items.length - 1
          : current < 0 ? 0
          : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        event.preventDefault();
        items[next]?.focus({ preventScroll: true });
      });
    }
    gallerySortMenu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (gallerySortPopover.matches(':popover-open')) gallerySortPopover.hidePopover();
        gallerySortTrigger.focus();
      }
    });
    renderGallerySortUi();

    const visibleStorageKey = 'seshat.catalog.visible-columns.v1';
    const stickyStorageKey = 'seshat.catalog.sticky-columns.v1';
    const storedVisible = (() => { try { const parsed = JSON.parse(window.localStorage.getItem(visibleStorageKey) || 'null'); return Array.isArray(parsed) ? new Set<string>(parsed) : null; } catch { return null; } })();
    const visibleColumns = storedVisible || new Set(catalogColumns.filter((item) => item.defaultVisible).map((item) => item.key));
    let stickyColumns = Math.max(0, Math.min(2, Number(window.localStorage.getItem(stickyStorageKey) ?? 2)));
    const saveVisibleColumns = () => window.localStorage.setItem(visibleStorageKey, JSON.stringify([...visibleColumns]));

    const effectiveVisibleColumns = () => {
      const next = new Set(visibleColumns);
      if (activeVirtualFolder === 'duplicates') next.add('filedIn');
      if (activeVirtualFolder === 'inbox-audit') next.add('inboxAudit');
      if (activeVirtualFolder === 'recently-read') next.add('lastReadAt');
      return next;
    };

    const setColumnVisible = (key: string, visible: boolean) => {
      if (visible) visibleColumns.add(key); else visibleColumns.delete(key);
      saveVisibleColumns();
      catalogTable?.setVisibleColumns(effectiveVisibleColumns());
    };
    const setStickyColumns = (count: number) => {
      stickyColumns = count;
      window.localStorage.setItem(stickyStorageKey, String(count));
      catalogTable?.setStickyColumns(count);
      setSaveState(count === 2 ? 'title and persons fixed' : count === 1 ? 'title fixed' : 'fixed columns unlocked');
    };
    const openCatalogHeaderMenu = (event: MouseEvent) => {
      const groups = new Map<string, VirtualCatalogColumn<ReferenceRow>[]>();
      catalogColumns.forEach((item) => groups.set(item.group, [...(groups.get(item.group) || []), item]));
      const fieldGroups: ContextMenuItem[] = [...groups].map(([group, items]) => ({
        label: group,
        children: items.map((item) => ({
          label: item.title,
          checked: visibleColumns.has(item.key),
          action: () => setColumnVisible(item.key, !visibleColumns.has(item.key)),
        })),
      }));
      openContextMenu(event, [
        { label: 'Fields', children: fieldGroups },
        {
          label: 'Sticky columns',
          children: [
            { label: 'Title + Persons', checked: stickyColumns === 2, action: () => setStickyColumns(2) },
            { label: 'Title only', checked: stickyColumns === 1, action: () => setStickyColumns(1) },
            { label: 'Unlock both', checked: stickyColumns === 0, action: () => setStickyColumns(0) },
          ],
        },
        { label: 'Show all fields', action: () => catalogColumns.forEach((item) => setColumnVisible(item.key, true)) },
        { label: 'Restore default fields', action: () => catalogColumns.forEach((item) => setColumnVisible(item.key, item.defaultVisible)) },
      ]);
    };

    catalogTable = createVirtualCatalogTable<ReferenceRow>({
      container: tableHost,
      columns: catalogColumns,
      visibleColumns: effectiveVisibleColumns(),
      stickyColumns,
      selectedIds: selectedReferences,
      initialSort: catalogSort,
      onSortChange: (next) => applyCatalogSort(next, 'table'),
      getRowClass: (row, index, rows) => {
        if (activeVirtualFolder !== 'duplicates') return [];
        const key = duplicateFingerprint(row);
        const prev = index > 0 ? rows[index - 1] : undefined;
        const classes = ['duplicate-group-row'];
        if (!prev || duplicateFingerprint(prev) !== key) classes.push('duplicate-group-start');
        return classes;
      },
      onSelectionChange: (ids, primaryId) => {
        if (primaryId) {
          activeReference = primaryId;
          treeSelectionAnchor = primaryId;
          renderProperties(primaryId);
        }
        syncTreeSelection();
        setSaveState(`${ids.length} selected`);
      },
      onRowDoubleClick: (row, columnKey, event) => {
        if (columnKey === 'persons') {
          if (row.access !== 'viewer') openContributorEditor(row);
          return;
        }
        controller.openDocument(row.id, event.altKey);
      },
      onRowContextMenu: (_row, event) => {
        const ids = selectedIds();
        if (!ids.length) return;
        openContextMenu(event, referenceMenuItems(ids));
      },
      onHeaderContextMenu: (event) => openCatalogHeaderMenu(event),
      onCellEdit: (row, prop, value) => {
        if (prop.startsWith('bibliographicFields.')) {
          const fieldKey = prop.slice('bibliographicFields.'.length);
          row.bibliographicFields = { ...row.bibliographicFields, [fieldKey]: value };
        } else {
          (row as any)[prop] = prop === 'year' ? (Number(value) || value) : value;
        }
        scheduleSave(row);
        if (prop === 'type' && activeReference === row.id) renderProperties(row.id);
      },
      onRowDragStart: (_row, event) => {
        setOpenDragData(event.dataTransfer, [...selectedReferences]);
      },
      onRowFileDrop: (row, file) => {
        if (row.access === 'owner') void replaceAssociatedFile(row.id, file);
      },
    });

    catalogTable.loadData(filteredRows());
    syncCatalogViewMode?.();
    syncCatalogContextColumns = () => {
      catalogTable?.setVisibleColumns(effectiveVisibleColumns());
    };
    if (catalogFilterStatus) {
      const groups = activeVirtualFolder === 'duplicates' ? duplicateSnapshot().groups.length : 0;
      catalogFilterStatus.textContent = activeVirtualFolder === 'duplicates'
        ? `${visibleCatalogRows.length} duplicate items · ${groups} groups`
        : `${visibleCatalogRows.length} / ${payload.references.length}`;
    }
  };

  const panel = (className: string): HTMLElement => {
    const element = document.createElement('section');
    element.className = `workspace-pod ${className}`;
    return element;
  };

  const podToolbar = (reference: ReferenceRow, element: HTMLElement, panelId?: string): HTMLElement => {
    const toolbar = document.createElement('header');
    toolbar.className = 'pod-toolbar';

    // Maximize button
    const maxBtn = document.createElement('button');
    maxBtn.type = 'button';
    maxBtn.innerHTML = '⤢';
    maxBtn.title = 'Maximize Panel';
    maxBtn.style.marginRight = '8px';
    maxBtn.style.padding = '0 6px';
    maxBtn.style.fontSize = '17px';
    maxBtn.style.cursor = 'pointer';
    maxBtn.style.border = '0';
    maxBtn.style.background = 'transparent';
    maxBtn.style.color = 'var(--muted)';

    maxBtn.addEventListener('click', () => {
      const isMax = element.classList.toggle('maximized-pod');
      if (!isMax) {
        element.classList.remove('show-maximized-toolbar');
      }
      if (screenfull && screenfull.isEnabled) {
        if (isMax) {
          screenfull.request(element).catch((err) => console.warn('screenfull request failed', err));
        } else if (screenfull.isFullscreen && screenfull.element === element) {
          screenfull.exit();
        }
      }
      if (isMax) {
        maxBtn.innerHTML = '⤣';
        maxBtn.title = 'Restore Panel Size';
        maxBtn.style.color = 'var(--green)';
      } else {
        maxBtn.innerHTML = '⤢';
        maxBtn.title = 'Maximize Panel';
        maxBtn.style.color = 'var(--muted)';
      }
    });

    if (screenfull && screenfull.isEnabled) {
      screenfull.on('change', () => {
        if (!screenfull.isFullscreen && element.classList.contains('maximized-pod')) {
          element.classList.remove('maximized-pod');
          element.classList.remove('show-maximized-toolbar');
          maxBtn.innerHTML = '⤢';
          maxBtn.title = 'Maximize Panel';
          maxBtn.style.color = 'var(--muted)';
        }
      });
    }

    element.addEventListener('click', (e) => {
      if (!element.classList.contains('maximized-pod')) return;
      if ((e.target as HTMLElement).closest('.pod-toolbar')) return;

      const rect = element.getBoundingClientRect();
      const clickY = e.clientY - rect.top;
      if (clickY < rect.height * 0.1) {
        e.stopPropagation();
        element.classList.toggle('show-maximized-toolbar');
      }
    });

    toolbar.appendChild(maxBtn);

    const label = document.createElement('span');
    label.textContent = `${reference.fileType} · ${reference.filename}`;
    toolbar.appendChild(label);

    // Document controls (PDF/Text pagination and zoom)
    const docControls = document.createElement('div');
    docControls.className = 'doc-toolbar-controls';
    docControls.style.display = 'flex';
    docControls.style.alignItems = 'center';
    docControls.style.gap = '5px';
    docControls.style.marginRight = '8px';
    docControls.style.marginLeft = 'auto'; // floats in middle between label and actions

    // Invert Colors Button
    const invertBtn = document.createElement('button');
    invertBtn.type = 'button';
    invertBtn.textContent = '◑';
    invertBtn.title = 'Invert Document Colors';
    let isInverted = false;
    invertBtn.addEventListener('click', () => {
      isInverted = !isInverted;
      invertBtn.style.color = isInverted ? 'var(--green)' : '';
      element.dispatchEvent(new CustomEvent('seshat:doc-toggle-invert', { detail: { active: isInverted } }));
    });
    docControls.appendChild(invertBtn);

    // 1:1 Zoom Button
    const zoom11Btn = document.createElement('button');
    zoom11Btn.type = 'button';
    zoom11Btn.textContent = '1:1';
    zoom11Btn.title = 'Fit current page or book spread · 1';
    zoom11Btn.addEventListener('click', () => {
      element.dispatchEvent(new CustomEvent('seshat:pdf-zoom-reset'));
    });
    docControls.appendChild(zoom11Btn);

    if (reference.format === 'pdf' || ['djvu', 'djv'].includes(reference.format)) {
      // Pagination Group
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.textContent = '◀';
      prevBtn.title = 'Previous Page';

      const pageIndicator = document.createElement('span');
      pageIndicator.textContent = '1 / —';
      pageIndicator.style.fontSize = '9px';
      pageIndicator.style.fontFamily = 'monospace';
      pageIndicator.style.color = 'var(--muted)';
      pageIndicator.style.padding = '0 4px';

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.textContent = '▶';
      nextBtn.title = 'Next Page';

      let currentPage = 1;
      let totalPages = 1;
      let isDouble = false;
      let isMosaic = false;
      const pageGoto=mountReaderPageInput(pageIndicator,(page)=>element.dispatchEvent(new CustomEvent('seshat:pdf-goto-page',{detail:{page,behavior:'auto'}})));

      prevBtn.addEventListener('click', () => {
        if (currentPage > 1) {
          element.dispatchEvent(new CustomEvent('seshat:pdf-goto-page', { detail: { page: adjacentPdfPage(currentPage, -1, totalPages, isDouble && !isMosaic) } }));
        }
      });

      nextBtn.addEventListener('click', () => {
        if (currentPage < totalPages) {
          element.dispatchEvent(new CustomEvent('seshat:pdf-goto-page', { detail: { page: adjacentPdfPage(currentPage, 1, totalPages, isDouble && !isMosaic) } }));
        }
      });

      element.addEventListener('seshat:pdf-page-changed', (e: any) => {
        currentPage = e.detail.page;
        totalPages = e.detail.total || totalPages;
        pageGoto.update(currentPage,totalPages);
      });

      // Double Page layout Toggle Button
      const doubleBtn = document.createElement('button');
      doubleBtn.type = 'button';
      doubleBtn.textContent = 'Book';
      doubleBtn.title = 'Toggle Double Page Facing View';

      // Mosaic layout Toggle Button
      const mosaicBtn = document.createElement('button');
      mosaicBtn.type = 'button';
      mosaicBtn.textContent = 'Grid';
      mosaicBtn.title = 'Toggle Mosaic Thumbnail Grid';

      doubleBtn.addEventListener('click', () => {
        isDouble = !isDouble;
        doubleBtn.textContent = isDouble ? '1-Page' : 'Book';
        doubleBtn.style.color = isDouble ? 'var(--green)' : '';
        element.dispatchEvent(new CustomEvent('seshat:pdf-toggle-double', { detail: { active: isDouble } }));
        if (isDouble && isMosaic) {
          isMosaic = false;
          mosaicBtn.style.color = '';
          element.dispatchEvent(new CustomEvent('seshat:pdf-toggle-mosaic', { detail: { active: false } }));
        }
      });

      mosaicBtn.addEventListener('click', () => {
        isMosaic = !isMosaic;
        mosaicBtn.style.color = isMosaic ? 'var(--green)' : '';
        element.dispatchEvent(new CustomEvent('seshat:pdf-toggle-mosaic', { detail: { active: isMosaic } }));
        if (isMosaic && isDouble) {
          isDouble = false;
          doubleBtn.textContent = 'Book';
          doubleBtn.style.color = '';
          element.dispatchEvent(new CustomEvent('seshat:pdf-toggle-double', { detail: { active: false } }));
        }
      });

      element.addEventListener('seshat:pdf-request-mode',((event:CustomEvent<{mode?:string;page?:number}>) => {
        if (event.detail?.mode === 'grid'&&!isMosaic) mosaicBtn.click();
        if (event.detail?.mode === 'page') {
          if(isMosaic)mosaicBtn.click();
          const page=Math.max(1,Math.min(totalPages,Number(event.detail.page||currentPage)));
          window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{element.dispatchEvent(new CustomEvent('seshat:pdf-goto-page',{detail:{page,behavior:'auto'}}));element.dispatchEvent(new CustomEvent('seshat:pdf-zoom-reset'));}));
        }
        if (event.detail?.mode === 'book') doubleBtn.click();
      }) as EventListener);

      docControls.append(prevBtn, pageIndicator, nextBtn, doubleBtn, mosaicBtn);
    }

    // Style buttons slightly
    docControls.querySelectorAll('button').forEach((btn) => {
      btn.style.height = '20px';
      btn.style.fontSize = '9px';
      btn.style.fontFamily = 'monospace';
      btn.style.border = '1px solid var(--hairline)';
      btn.style.background = 'transparent';
      btn.style.color = 'var(--muted)';
      btn.style.cursor = 'pointer';
      btn.style.padding = '0 6px';
      btn.style.display = 'inline-flex';
      btn.style.alignItems = 'center';
      btn.addEventListener('mouseenter', () => { btn.style.borderColor = 'var(--green)'; btn.style.color = 'var(--ink)'; });
      btn.addEventListener('mouseleave', () => { btn.style.borderColor = 'var(--hairline)'; btn.style.color = 'var(--muted)'; });
    });

    toolbar.appendChild(docControls);

    readerSearchDisposers.get(element)?.();
    if(['pdf','djvu','djv','epub'].includes(String(reference.format||'').toLowerCase())){
      const searchButton=document.createElement('button');searchButton.type='button';searchButton.className='reader-search-trigger';searchButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';searchButton.title='Search within item · Ctrl/Command F';searchButton.ariaLabel=searchButton.title;
      toolbar.appendChild(searchButton);readerSearchDisposers.set(element,mountReaderSearch(element,searchButton));
    }

    const readButton=document.createElement('button');readButton.type='button';readButton.className='read-aloud-button pod-icon-btn';readButton.dataset.iconButton='true';readButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';readButton.setAttribute('aria-label','Read aloud');const stopReadButton=document.createElement('button');stopReadButton.type='button';stopReadButton.className='read-aloud-stop pod-icon-btn';stopReadButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>';stopReadButton.title='Stop reading';stopReadButton.setAttribute('aria-label','Stop reading');stopReadButton.hidden=true;readAloudDisposers.get(element)?.();readAloudDisposers.set(element,readAloud.attach({referenceId:reference.id,language:reference.language||navigator.language,container:element,button:readButton,stopButton:stopReadButton,report:setSaveState,chirpEnabled:payload.chirpEnabled}));toolbar.append(readButton,stopReadButton);
    if(reference.hasKokoroNarration||reference.hasChirpNarration){const provider=reference.hasKokoroNarration?'kokoro':'chirp';const rendered=document.createElement('button');rendered.type='button';rendered.className='rendered-narration-button pod-icon-btn';rendered.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>';rendered.title=`Play rendered ${provider} audio narration`;rendered.setAttribute('aria-label',rendered.title);rendered.addEventListener('click',()=>element.dispatchEvent(new CustomEvent('seshat:play-rendered',{detail:{provider}})));toolbar.appendChild(rendered);}

    const actions: Array<[string, string, string]> = [
      ['text','Extracted text','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></svg>'],
      ['graph','Knowledge graph','<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="7" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8.2 7.2 15.6 7.1M7.3 8.2 10.7 15.8M16.7 9.2 13.3 15.8"/></svg>'],
      ['structure','Document structure','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M8 12h12M8 18h12M4 12h1M4 18h1"/></svg>'],
      ['analysis','Analysis','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/></svg>'],
      ['annotation','Annotations','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'],
    ];
    for (const [kind, title, svg] of actions) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pod-icon-btn'; button.innerHTML = svg; button.title = title; button.setAttribute('aria-label', title);
      button.addEventListener('click', () => kind === 'text' || kind === 'structure'
        ? controller.openDerivative(reference.id, kind) : controller.openTool(kind as ToolKind, reference.id));
      toolbar.appendChild(button);
    }
    const original = document.createElement('a');
    original.className = 'pod-icon-btn';
    original.href = `/api/library/${reference.id}/original`; original.target = '_blank';
    original.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/></svg>';
    original.title = 'Open original file in new tab'; original.setAttribute('aria-label', original.title);
    toolbar.appendChild(original);

    // Phone document close returns to the collection sidebar.
    if (panelId && isPhoneLayout()) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.innerHTML = '✕';
      closeBtn.title = 'Close Panel';
      closeBtn.style.marginLeft = 'auto';
      closeBtn.style.padding = '0 10px';
      closeBtn.style.cursor = 'pointer';
      closeBtn.style.border = '0';
      closeBtn.style.background = 'transparent';
      closeBtn.style.color = 'var(--muted)';
      closeBtn.style.fontSize = '14px';
      closeBtn.addEventListener('click', () => {
        element.classList.remove('maximized-pod');
        api.getPanel(panelId)?.api.close();
        if(api.hasMaximizedGroup())api.exitMaximizedGroup();root.classList.remove('mobile-focus-mode','properties-open');window.dispatchEvent(new CustomEvent('seshat:set-sidebar',{detail:{collapsed:false}}));
      });
      toolbar.appendChild(closeBtn);
    }

    return toolbar;
  };

  const renderDocument = (element: HTMLElement, referenceId: string, panelId?: string) => {
    documentDisposers.get(element)?.(); documentDisposers.delete(element);
    readerSearchDisposers.get(element)?.(); readerSearchDisposers.delete(element);
    readAloudDisposers.get(element)?.(); readAloudDisposers.delete(element);
    element.replaceChildren();
    const reference = references.get(referenceId);
    if (!reference) { element.textContent = 'Reference not found.'; return; }
    element.dataset.referenceId = referenceId;
    if (panelId) element.dataset.panelId = panelId; else delete element.dataset.panelId;
    activeReference = referenceId;
    window.dispatchEvent(new CustomEvent('seshat:active-reference-changed', { detail: { referenceId } }));
    element.appendChild(podToolbar(reference, element, panelId));
    const body = document.createElement('div'); body.className = 'pod-document-body'; element.appendChild(body);
    if (reference.format === 'pdf' || ['djvu', 'djv'].includes(reference.format)) {
      body.classList.add('pod-pdf-body'); const renderId = crypto.randomUUID(); element.dataset.renderId = renderId;
      const isDjVu=['djvu','djv'].includes(reference.format);
      const sourceUrl = isDjVu ? `/api/library/${encodeURIComponent(reference.id)}/original` : undefined;
      const textOverlayUrl = isDjVu ? `/api/library/${encodeURIComponent(reference.id)}/artifact/djvu-text` : undefined;
      void mountPdfViewer(body, reference.id, reference.title, setSaveState, sourceUrl, textOverlayUrl, isDjVu?'djvu':'pdf').then((dispose) => {
        if (element.dataset.renderId !== renderId || !element.isConnected) dispose(); else documentDisposers.set(element, dispose);
      }).catch((error) => { body.textContent = error instanceof Error ? error.message : 'Document viewer unavailable'; });
    } else if (reference.format === 'epub') {
      const renderId = crypto.randomUUID(); element.dataset.renderId = renderId;
      void mountEpubReader(body, reference.id, reference.title, setSaveState).then((dispose) => {
        if (element.dataset.renderId !== renderId || !element.isConnected) dispose(); else documentDisposers.set(element, dispose);
      }).catch((error) => { body.textContent = error instanceof Error ? error.message : 'EPUB viewer unavailable'; });
    } else if (reference.format === 'webarchive') {
      const renderId = crypto.randomUUID(); element.dataset.renderId = renderId;
      void mountHtmlReader(body, reference.id, reference.title, setSaveState).then((dispose) => {
        if (element.dataset.renderId !== renderId || !element.isConnected) dispose(); else documentDisposers.set(element, dispose);
      }).catch((error) => { body.textContent = error instanceof Error ? error.message : 'WebArchive reader unavailable'; });
    } else void mountText(body, reference.id, 'markdown');
  };

  const documentRenderer = (referenceId: string, panelId?: string): IContentRenderer => {
    const element = panel('document-pod');
    return { element, init() { renderDocument(element, referenceId, panelId); }, dispose() { element.classList.remove('maximized-pod'); documentDisposers.get(element)?.(); documentDisposers.delete(element);readerSearchDisposers.get(element)?.();readerSearchDisposers.delete(element);readAloudDisposers.get(element)?.();readAloudDisposers.delete(element); } };
  };

  const previewRenderer = (panelId?: string): IContentRenderer => {
    const element = panel('document-pod');
    return { element, init() { previewRender = (referenceId) => renderDocument(element, referenceId, panelId); if (activeReference) previewRender(activeReference); }, dispose() { previewRender = null; element.classList.remove('maximized-pod'); documentDisposers.get(element)?.(); documentDisposers.delete(element);readerSearchDisposers.get(element)?.();readerSearchDisposers.delete(element);readAloudDisposers.get(element)?.();readAloudDisposers.delete(element); } };
  };

  const mountText = async (element: HTMLElement, referenceId: string, kind: 'markdown' | 'structure') => {
    element.classList.add('pod-reading-surface');
    const response = await fetch(`/api/library/${referenceId}/artifact/${kind}`);
    if (!response.ok) { element.textContent = kind === 'structure' ? 'Structure is not available yet.' : 'Extracted text is not available yet.'; return; }

    const wrapper = document.createElement('div');
    wrapper.className = 'pod-reading-wrapper';
    element.appendChild(wrapper);

    if (kind === 'structure') {
      type StructureSection = { id: string; level?: number; title?: string; page?: number; kind?: string };
      type StructureBlock = { id: string; kind?: string; label?: string; page?: number; sectionId?: string | null; text?: string };
      const data = await response.json() as { sections?: StructureSection[]; blocks?: StructureBlock[] };
      wrapper.classList.add('structure-outline');
      const icons: Record<string, string> = {
        section: '§', introduction: 'I', references: 'R', appendix: 'A', toc: '≡',
        paragraph: '□', formula: '∑', picture: '▧', table: '▦', list: '⋮', caption: 'C', code: '<>', form: '✓',
      };
      const labels: Record<string, string> = {
        paragraph: 'paragraph', formula: 'formula', picture: 'image', table: 'table', list: 'list', caption: 'caption', code: 'code', form: 'form',
      };
      const naturalStructureText=(value:string)=>{const letters=[...value].filter((character)=>/\p{L}/u.test(character));if(letters.length<2||letters.some((character)=>character!==character.toLocaleUpperCase()))return value;const connectors=new Set(['a','al','and','by','con','de','del','e','el','en','for','in','la','las','los','of','on','o','or','para','por','the','to','u','with','y']);let index=0;return value.toLocaleLowerCase().replace(/\p{L}[\p{L}\p{M}'’]*/gu,(word)=>{const first=index++===0;if(/^(?=[ivxlcdm]+$)m{0,4}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/u.test(word)&&word.length<=8)return word.toLocaleUpperCase();if(!first&&connectors.has(word))return word;return word.replace(/\p{L}/u,(letter)=>letter.toLocaleUpperCase());});};
      const goToPage = (page: unknown) => {
        const target = Number(page); if (!Number.isFinite(target) || target < 1) return;
        const documentElement=[...root.querySelectorAll<HTMLElement>('.document-pod[data-reference-id]')].find((candidate)=>candidate.dataset.referenceId===referenceId);
        const documentPanel=documentElement?.dataset.panelId?api.getPanel(documentElement.dataset.panelId):undefined;
        if(documentPanel){documentPanel.api.setActive();if(isPhoneLayout()){closePhoneAuxiliaryPanels(documentPanel.id);maximizePhonePanel(documentPanel.id);}window.setTimeout(()=>navigatePdfToPage(referenceId,target),0);}
        else{controller.openDocument(referenceId);navigatePdfToPage(referenceId,target);}
      };
      const legend = document.createElement('div'); legend.className = 'structure-legend';
      for (const kind of ['paragraph', 'formula', 'picture', 'table']) {
        const key = document.createElement('span'); key.innerHTML = `<i>${icons[kind]}</i>${labels[kind]}`; legend.appendChild(key);
      }
      wrapper.appendChild(legend);
      const blocksBySection = new Map<string, StructureBlock[]>();
      for (const block of (data.blocks || []).slice(0, 4000)) {
        const key = block.sectionId || '__root__'; const rows = blocksBySection.get(key) || []; rows.push(block); blocksBySection.set(key, rows);
      }
      const list = document.createElement('ol'); list.className = 'pod-outline';
      const renderBlocks = (blocks: StructureBlock[]) => {
        if (!blocks.length) return null;
        const rail = document.createElement('div'); rail.className = 'structure-block-rail';
        for (const block of blocks) {
          const kind = block.kind || 'paragraph'; const marker = document.createElement('button'); marker.type = 'button';
          marker.className = `structure-block structure-block-${kind}`; marker.textContent = icons[kind] || '□';
          marker.title = `${labels[kind] || block.label || kind}${block.page ? ` · p. ${block.page}` : ''}${block.text ? ` · ${naturalStructureText(block.text.slice(0, 120))}` : ''}`;
          marker.setAttribute('aria-label', marker.title); marker.disabled = !block.page; marker.addEventListener('click', (event) => { event.stopPropagation(); goToPage(block.page); }); rail.appendChild(marker);
        }
        return rail;
      };
      const rootBlocks = renderBlocks(blocksBySection.get('__root__') || []);
      if (rootBlocks) { const root = document.createElement('li'); root.className = 'structure-root-blocks'; root.appendChild(rootBlocks); list.appendChild(root); }
      for (const section of (data.sections || []).slice(0, 1000)) {
        const item = document.createElement('li'); item.className = 'structure-section'; item.style.setProperty('--outline-level', String(Math.min(5, Math.max(0, Number(section.level || 1) - 1))));
        const row = document.createElement('button'); row.type = 'button'; row.className = 'structure-section-row'; row.disabled = !section.page; row.dataset.level = String(section.level || 1);
        const semantic = section.kind || 'section'; const glyph = document.createElement('i'); glyph.className = `structure-kind structure-kind-${semantic}`; glyph.textContent = icons[semantic] || '§';
        const copy = document.createElement('span'); copy.className = 'structure-section-copy';
        const heading = document.createElement('span'); heading.className = 'structure-section-title'; heading.textContent = naturalStructureText(section.title || 'Untitled section'); copy.appendChild(heading);
        const rail = renderBlocks(blocksBySection.get(section.id) || []); if (rail) copy.appendChild(rail);
        const page = document.createElement('small'); page.textContent = section.page ? `p. ${section.page}` : `h${section.level || 1}`;
        row.append(glyph, copy, page); row.addEventListener('click', () => goToPage(section.page)); item.appendChild(row); list.appendChild(item);
      }
      wrapper.appendChild(list);
    } else {
      const pre = document.createElement('pre'); pre.textContent = await response.text(); wrapper.appendChild(pre);
    }

    // Local pinch-to-zoom for text view (prevents viewport page zoom) with scroll centering
    let textStartDist = 0;
    let textZoom = 1.0;
    let textZoomStart = 1.0;
    let textTouchCenterX = 0;
    let textTouchCenterY = 0;
    let textContentX = 0;
    let textContentY = 0;

    element.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        textStartDist = Math.sqrt(dx * dx + dy * dy);
        textZoomStart = textZoom;

        const rect = element.getBoundingClientRect();
        textTouchCenterX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        textTouchCenterY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;

        textContentX = (element.scrollLeft + textTouchCenterX) / textZoom;
        textContentY = (element.scrollTop + textTouchCenterY) / textZoom;
      }
    }, { passive: false });

    element.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (textStartDist > 0) {
          const factor = dist / textStartDist;
          textZoom = Math.max(0.5, Math.min(3.0, textZoomStart * factor));
          wrapper.style.zoom = String(textZoom);
          if (!('zoom' in document.documentElement.style)) {
            wrapper.style.transform = `scale(${textZoom})`;
            wrapper.style.transformOrigin = 'top left';
          }
          element.scrollLeft = textContentX * textZoom - textTouchCenterX;
          element.scrollTop = textContentY * textZoom - textTouchCenterY;
        }
      }
    }, { passive: false });

    element.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) {
        textStartDist = 0;
      }
    }, { passive: true });

    element.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const rect = element.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const px = (element.scrollLeft + mouseX) / textZoom;
        const py = (element.scrollTop + mouseY) / textZoom;

        const delta = -e.deltaY * 0.01;
        textZoom = Math.max(0.5, Math.min(3.0, textZoom + delta));
        wrapper.style.zoom = String(textZoom);
        if (!('zoom' in document.documentElement.style)) {
          wrapper.style.transform = `scale(${textZoom})`;
          wrapper.style.transformOrigin = 'top left';
        }
        element.scrollLeft = px * textZoom - mouseX;
        element.scrollTop = py * textZoom - mouseY;
      }
    }, { passive: false });

    const parent = element.parentElement || element;
    parent.addEventListener('seshat:pdf-zoom-reset', () => {
      textZoom = 1.0;
      wrapper.style.zoom = '1.0';
      wrapper.style.transform = '';
      element.scrollTop = 0;
      element.scrollLeft = 0;
    });

    parent.addEventListener('seshat:doc-toggle-invert', (e: any) => {
      const active = e.detail.active;
      element.classList.toggle('inverted-doc-parent', active);
      wrapper.classList.toggle('inverted-doc', active);
    });

    // Margin invisible page turning areas (25% left/right edges) for text view
    element.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button, a, input, select')) return;
      const selection = window.getSelection();
      if (selection && selection.toString().trim().length > 0) return;

      const rect = element.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const ratio = clickX / rect.width;

      if (ratio < 0.25) {
        element.scrollBy({
          top: -element.clientHeight,
          behavior: 'smooth'
        });
      } else if (ratio > 0.75) {
        element.scrollBy({
          top: element.clientHeight,
          behavior: 'smooth'
        });
      }
    });

    // Double tap/click to zoom reset for text view
    element.addEventListener('dblclick', (e) => {
      if ((e.target as HTMLElement).closest('button, a, input, select')) return;
      parent.dispatchEvent(new CustomEvent('seshat:pdf-zoom-reset'));
    });
  };

  const derivativeRenderer = (referenceId: string, kind: 'text' | 'structure', panelId?:string): IContentRenderer => {
    const element = panel(`${kind}-pod`);
    return { element, init() { if(kind==='structure'){const mobileActions=document.createElement('div');mobileActions.className='structure-mobile-actions';addMobileCloseButton(mobileActions,panelId);element.appendChild(mobileActions);}else{const header=document.createElement('header');header.className='pod-heading';header.innerHTML='<div><div class="eyebrow">Document</div><h2>Text</h2></div>';addMobileCloseButton(header,panelId);element.appendChild(header);}void mountText(element, referenceId, kind === 'text' ? 'markdown' : 'structure'); } };
  };

  const maximizePhonePanel=(panelId:string)=>{if(!isPhoneLayout())return;root.classList.remove('properties-open');root.classList.add('mobile-focus-mode');window.setTimeout(()=>{const target=api.getPanel(panelId);if(!target)return;if(api.hasMaximizedGroup())api.exitMaximizedGroup();target.api.setActive();api.maximizeGroup(target);window.dispatchEvent(new Event('resize'));},0);};
  const closePhoneAuxiliaryPanels=(except?:string)=>{if(!isPhoneLayout())return;api.panels.filter((candidate)=>candidate.id!==except&&candidate.id!=='document-preview'&&candidate.id!=='catalog').forEach((candidate)=>candidate.api.close());};
  const restorePhoneDocument=()=>{if(!isPhoneLayout())return;root.classList.remove('properties-open');const documentPanel=api.getPanel('document-preview');if(!documentPanel){root.classList.remove('mobile-focus-mode');window.dispatchEvent(new CustomEvent('seshat:set-sidebar',{detail:{collapsed:false}}));return;}maximizePhonePanel('document-preview');};

  const addMobileCloseButton = (header: HTMLElement, panelId?: string) => {
    if (!panelId) return;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pod-mobile-close-btn';
    closeBtn.innerHTML = '✕';
    closeBtn.style.border = '0';
    closeBtn.style.background = 'transparent';
    closeBtn.style.color = 'var(--muted)';
    closeBtn.style.cursor = 'pointer';
    closeBtn.style.padding = '4px 10px';
    closeBtn.style.fontSize = '14px';
    closeBtn.style.marginLeft = 'auto';
    closeBtn.addEventListener('click', () => {
      api.getPanel(panelId)?.api.close();
      window.setTimeout(restorePhoneDocument,0);
    });
    header.appendChild(closeBtn);
  };

  const toolRenderer = (kind: ToolKind, referenceId?: string, panelId?: string): IContentRenderer => {
    const element = panel('future-tool-pod');
    let disposeAnnotation: () => void = () => undefined; let disposed = false;
    return { element, init() {
      const reference = referenceId ? references.get(referenceId) : undefined;
      if (kind === 'annotation' && reference) {
        element.classList.remove('future-tool-pod');
        const initialEditId=pendingAnnotationEdits.get(reference.id);pendingAnnotationEdits.delete(reference.id);
        void mountAnnotationWorkspace(element, reference.id, reference.title, setSaveState, { indexOnly: true, initialEditId }).then((dispose) => {
          if (disposed) dispose(); else disposeAnnotation = dispose;
        });
        return;
      }
      if (kind === 'graph') {
        const globalGraph = !referenceId;
        element.classList.remove('future-tool-pod'); element.classList.add('graph-tool-pod');
        const body = document.createElement('div'); body.className = 'graph-body';
        const stage = document.createElement('div'); stage.className = 'force-graph-stage';
        const sidebar = document.createElement('aside'); sidebar.className = 'graph-sidebar'; sidebar.setAttribute('aria-label','Graph sidebar');
        const sidebarClose = document.createElement('button'); sidebarClose.type = 'button'; sidebarClose.className = 'graph-sidebar-close'; sidebarClose.title = 'Hide graph sidebar'; sidebarClose.setAttribute('aria-label','Hide graph sidebar'); sidebarClose.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3 10.5 8l-5 5"/></svg>';
        const section=(label:string,open:boolean)=>{const details=document.createElement('details');details.className='graph-sidebar-section';details.open=open;const summary=document.createElement('summary');const text=document.createElement('span');text.textContent=label;const badge=document.createElement('b');summary.append(text,badge);const content=document.createElement('div');content.className='graph-sidebar-content';details.append(summary,content);sidebar.appendChild(details);return{details,summary,content,badge};};
        const infoSection=section('Graph info',true); infoSection.badge.replaceWith(sidebarClose);
        const graphKind=document.createElement('span'); graphKind.className='graph-info-kind'; graphKind.textContent=reference?'Document graph':'Knowledge graph';
        const graphScope=document.createElement('strong'); graphScope.className='graph-info-scope'; setInlineTitle(graphScope,reference?.title||'All references');
        const count=document.createElement('span'); count.className='graph-info-count'; count.textContent='Loading…';
        infoSection.content.append(graphKind,graphScope,count);
        const controlsSection=section('Controls',true); controlsSection.badge.remove();
        const controls=document.createElement('div'); controls.className='graph-controls'; controlsSection.content.appendChild(controls);
        const conceptsSection=section('Concepts',true);
        const conceptSidebar=document.createElement('div'); conceptSidebar.className='graph-concepts'; conceptsSection.content.appendChild(conceptSidebar);
	        const selectionSection=section('Selection',true);
	        const selectionList=document.createElement('div');selectionList.className='graph-selection-list';
	        const inspector=document.createElement('div'); inspector.className='graph-inspector'; inspector.innerHTML='<p>Select a paper or association to inspect its evidence.</p>'; selectionSection.content.append(selectionList,inspector);
	        const abstractSection=section('Abstract',false);abstractSection.badge.remove();
	        const abstractSidebar=document.createElement('div');abstractSidebar.className='graph-abstract';abstractSidebar.innerHTML='<p>Select a paper to read its abstract.</p>';abstractSection.content.appendChild(abstractSidebar);
	        const referencesSection=section('Refs',true);
	        const referenceSidebar=document.createElement('div');referenceSidebar.className='graph-reference-list';referenceSidebar.innerHTML='<p>Select a paper to inspect its references.</p>';referencesSection.content.appendChild(referenceSidebar);
	        const citationsSection=section('Cited by',false);
        const citationSidebar=document.createElement('div');citationSidebar.className='graph-reference-list';citationSidebar.innerHTML='<p>Open this section to find papers that cite the selection.</p>';citationsSection.content.appendChild(citationSidebar);
        const similarSection=section('Similar',false);
        const similarSidebar=document.createElement('div');similarSidebar.className='graph-reference-list';similarSidebar.innerHTML='<p>Open this section to find related and structurally similar papers.</p>';similarSection.content.appendChild(similarSidebar);
        const stageActions=document.createElement('div'); stageActions.className='graph-stage-actions';
        const sidebarOpen=document.createElement('button'); sidebarOpen.type='button'; sidebarOpen.className='graph-sidebar-open'; sidebarOpen.title='Show graph sidebar'; sidebarOpen.setAttribute('aria-label','Show graph sidebar'); sidebarOpen.setAttribute('aria-expanded','false'); sidebarOpen.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3 5.5 8l5 5"/></svg>';
        stageActions.appendChild(sidebarOpen); addMobileCloseButton(stageActions,panelId);
        body.append(stage,sidebar,stageActions); element.appendChild(body);
        const setSidebarOpen=(open:boolean)=>{body.classList.toggle('graph-sidebar-hidden',!open);sidebarOpen.hidden=open;sidebarOpen.setAttribute('aria-expanded',String(open));sidebar.setAttribute('aria-hidden',String(!open));window.localStorage.setItem(GRAPH_SIDEBAR_KEY,open?'open':'closed');};
        sidebarOpen.addEventListener('click',()=>setSidebarOpen(true)); sidebarClose.addEventListener('click',(event)=>{event.preventDefault();event.stopPropagation();setSidebarOpen(false);});
        setSidebarOpen(window.localStorage.getItem(GRAPH_SIDEBAR_KEY)!=='closed');
        let graph: any = null; let resizeGraph: ResizeObserver | null = null; let graphDocumentChange: EventListener | null = null; let currentGraphReferenceId = referenceId || null; const collapsed = new Set<string>(); let focusId: string | null = null;
        disposeAnnotation = () => { if (graphDocumentChange) window.removeEventListener('seshat:active-reference-changed', graphDocumentChange); resizeGraph?.disconnect(); graph?._destructor?.(); graph = null; };
        const url = referenceId ? `/api/knowledge-graph?paperId=${encodeURIComponent(referenceId)}` : '/api/knowledge-graph/corpus';
        void fetch(url).then((response) => response.json()).then((data) => {
          if (disposed) return;
          const baseNodes = (data.nodes || []).map((node:any) => ({ ...node, classification:node.kind || 'automatic' }));
          const baseLinks = (data.edges || []).map((edge:any,index:number) => ({ ...edge, id:edge.id || `auto-edge:${index}` }));
          const allNodes = [...baseNodes]; const allLinks = [...baseLinks];
          const enabled: Record<string,boolean> = { paper:!globalGraph,author:!globalGraph,topic:true,emergence:false,venue:true,institution:true,collection:true };
          const enabledEdges: Record<string,boolean> = { cites:true,'related-to':true,'bibliographic-coupling':true,'co-citation':true,'shared-author':true,'shared-topic':true,'authored-by':true,'has-topic':true,'published-in':true,'affiliated-with':true,'belongs-to-collection':true,'concept-related':true,'concept-author':true,'concept-emergence':true };
          let neighborDepth = 0; let folding = false; let minimumWeight = 0; let graphQuery = ''; let layoutMode: 'relevance' | 'concepts' = 'relevance';const selectedNodeIds=new Set<string>();const discoveryRequests:Record<'references'|'citations'|'similar',number>={references:0,citations:0,similar:0};let activeDiscoveryNode:any=null;let hierarchyRootId:string|null=null;let hoveredNodeId:string|null=null;let hoveredBranchIds=new Set<string>();let stability=.7;let showConceptClouds=true;let renderedNodes:any[]=[];let renderedLinks:any[]=[];
          const sourceId = (link:any) => String(typeof link.source === 'object' ? link.source.id : link.source); const targetId = (link:any) => String(typeof link.target === 'object' ? link.target.id : link.target);
          const paperKinds=new Set(['paper','work','document','publication','article','ebook']);
          const conceptKinds=new Set(['concept','topic','relatedconcept']);
          const authorKinds=new Set(['person','author','editor','composer','performer']);
          const emergenceKinds=new Set(['emergence','emerging-language']);
          const nodeKind=(node:any)=>normalize(node.kind||node.classification).replaceAll('_','-');
          let degreeCache=new Map<string,number>();let neighborCache=new Map<string,string[]>();let nodeCache=new Map<string,any>();let paperAuthorCache=new Map<string,string[]>();let repulsion:number=GRAPH_LAYOUT_DEFAULTS.repulsion;let linkDistance:number=GRAPH_LAYOUT_DEFAULTS.distance;
          const refreshDegrees=()=>{degreeCache=new Map<string,number>();neighborCache=new Map<string,string[]>();nodeCache=new Map(allNodes.map((node:any)=>[String(node.id),node]));paperAuthorCache=new Map<string,string[]>();allLinks.forEach((link:any)=>{const source=sourceId(link),target=targetId(link),relation=String(link.relation||link.kind||'').toLowerCase();degreeCache.set(source,(degreeCache.get(source)||0)+1);degreeCache.set(target,(degreeCache.get(target)||0)+1);neighborCache.set(source,[...(neighborCache.get(source)||[]),target]);neighborCache.set(target,[...(neighborCache.get(target)||[]),source]);if(relation==='authored-by'){const author=nodeCache.get(target);if(author)paperAuthorCache.set(source,[...(paperAuthorCache.get(source)||[]),String(author.label||'')].filter(Boolean));}});};
          const nodeRelevance=(node:any)=>Math.log1p(Number(node.properties?.citedByCount||node.properties?.count||node.count||0))+Math.sqrt(degreeCache.get(String(node.id))||0)+Number(node.properties?.score||node.properties?.strength||0)*2;
          const nodeRadius=(node:any)=>Math.max(4,Math.min(18,Number(node.properties?.radius)||5+nodeRelevance(node)*.45));
          const paperMeta=(node:any)=>{const local=references.get(String(node.properties?.referenceId||''));const authors=local?.contributors.filter((person)=>person.role==='author').map((person)=>person.family||person.literal||[person.given,person.family].filter(Boolean).join(' ')).filter(Boolean);const fallback=local?.contributorsDisplay||paperAuthorCache.get(String(node.id))||node.properties?.authors||node.properties?.author;const author=compactGraphAuthor(authors?.length?authors:fallback);const year=String(node.properties?.year||local?.year||'n.d.');return{author,year};};
          const nodeLabelLines=(node:any)=>{const label=plainInlineTitle(node.label||'');if(!paperKinds.has(nodeKind(node)))return wrapGraphLabel(label,emergenceKinds.has(nodeKind(node))?28:24,3);const {author,year}=paperMeta(node);if(hoveredNodeId===String(node.id))return[...wrapGraphLabel(label,30,8),`${author} · ${year}`];return[author,year];};
          const mergeGraphData=(nodes:any[],edges:any[])=>{const nodeMap=new Map(allNodes.map((node:any)=>[String(node.id),node]));nodes.forEach((node:any)=>{const current=nodeMap.get(String(node.id));const incoming={...node,properties:{...(node.properties||{})}};nodeMap.set(String(node.id),current?{...current,...incoming,properties:{...(current.properties||{}),...incoming.properties}}:incoming);});const edgeMap=new Map(allLinks.map((edge:any)=>[String(edge.id),edge]));edges.forEach((edge:any)=>edgeMap.set(String(edge.id),{...edge,source:sourceId(edge),target:targetId(edge),properties:{...(edge.properties||{})}}));allNodes.splice(0,allNodes.length,...nodeMap.values());allLinks.splice(0,allLinks.length,...edgeMap.values());};
          const seedExpansion=(rootId:string,nodes:any[],mode:'references'|'citations'|'similar')=>{const rootNode=allNodes.find((candidate:any)=>String(candidate.id)===rootId),known=new Set(allNodes.map((candidate:any)=>String(candidate.id))),fresh=nodes.filter((candidate:any)=>!known.has(String(candidate.id)));const originX=Number(rootNode?.x)||0,originY=Number(rootNode?.y)||0,direction=mode==='references'?1:mode==='citations'?-1:0;fresh.forEach((node:any,index:number)=>{const slot=index%8,ring=Math.floor(index/8)+1,spread=(slot/7-.5)*Math.PI*.9,angle=direction?direction*Math.PI/2+spread:(index/Math.max(1,fresh.length))*Math.PI*2,radius=Math.min(420,linkDistance*.65+ring*48);node.x=originX+Math.cos(angle)*radius;node.y=originY+Math.sin(angle)*radius;node.vx=0;node.vy=0;});allNodes.forEach((node:any)=>{node.vx=0;node.vy=0;});hierarchyRootId=rootId;};
          const addLocalKeywordSeeds=(nextReferenceId:string)=>{const local=references.get(nextReferenceId);if(!local)return;let rootNode=allNodes.find((node:any)=>String(node.properties?.referenceId||'')===nextReferenceId);if(!rootNode){rootNode={id:`paper:local:${nextReferenceId}`,kind:'paper',label:local.title,properties:{referenceId:nextReferenceId,local:true,referenceCount:0}};allNodes.push(rootNode);}const nodes:any[]=[];const edges:any[]=[];for(const keyword of local.keywords){const normalized=normalizeGraphKeyword(keyword);if(!normalized)continue;let concept=allNodes.find((node:any)=>conceptKinds.has(nodeKind(node))&&normalizeGraphKeyword(node.label)===normalized);if(!concept){concept={id:`concept:keyword:${encodeURIComponent(normalized).slice(0,180)}`,kind:'concept',label:keyword,properties:{localKeyword:true,keyword}};nodes.push(concept);}edges.push({id:`keyword:${nextReferenceId}:${encodeURIComponent(normalized)}`,source:String(rootNode.id),target:String(concept.id),relation:'has-topic',weight:1,properties:{directed:true,evidence:{method:'vault-keyword'},provenance:{source:'catalog'}}});}mergeGraphData(nodes,edges);};
          if(referenceId)addLocalKeywordSeeds(referenceId);
          const applyLayout=(reheat=true)=>{if(!graph)return;const hierarchy=hierarchyRootId?citationHierarchyDepths(hierarchyRootId,allLinks):new Map<string,number>();graph.d3VelocityDecay(stability);graph.d3AlphaDecay(.075);graph.d3Force('charge')?.strength((node:any)=>-Math.min(GRAPH_LAYOUT_DEFAULTS.maximumRepulsion,repulsion+nodeRelevance(node)*28));graph.d3Force('link')?.distance((link:any)=>Math.max(70,linkDistance-Number(link.weight||0)*12));const collision:any=forceCollide((node:any)=>graphLabelCollisionRadius(nodeLabelLines(node),nodeRadius(node)));graph.d3Force('collide',collision.strength(1).iterations(2));if(globalGraph){graph.d3Force('radial',null);graph.d3Force('x',forceX((node:any)=>authorKinds.has(nodeKind(node))?-230:paperKinds.has(nodeKind(node))?230:0).strength((node:any)=>conceptKinds.has(nodeKind(node))?.02:.075));graph.d3Force('y',forceY((node:any)=>emergenceKinds.has(nodeKind(node))?-210:authorKinds.has(nodeKind(node))?150:paperKinds.has(nodeKind(node))?150:0).strength((node:any)=>conceptKinds.has(nodeKind(node))?.02:.075));}else if(layoutMode==='concepts'){graph.d3Force('x',forceX(0).strength(.025));graph.d3Force('y',forceY((node:any)=>conceptKinds.has(nodeKind(node))?-100:paperKinds.has(nodeKind(node))?90:220).strength((node:any)=>conceptKinds.has(nodeKind(node))?.28:.1));graph.d3Force('radial',forceRadial((node:any)=>conceptKinds.has(nodeKind(node))?Math.max(20,170-nodeRelevance(node)*10):paperKinds.has(nodeKind(node))?250:360,0,0).strength(.09));}else{const gap=Math.min(180,Math.max(110,linkDistance*.85));graph.d3Force('radial',null);graph.d3Force('x',forceX(0).strength((node:any)=>hierarchy.has(String(node.id)) ? .055 : .012));graph.d3Force('y',forceY((node:any)=>{const depth=hierarchy.get(String(node.id));if(depth!==undefined)return depth*gap;return paperKinds.has(nodeKind(node))?-Math.min(120,nodeRelevance(node)*12):conceptKinds.has(nodeKind(node))?120:210;}).strength((node:any)=>hierarchy.has(String(node.id)) ? .34 : .065));}if(reheat)graph.d3ReheatSimulation();};
          const visibleData = () => {
            let nodes = allNodes.filter((node:any) => (!(node.kind in enabled) || enabled[node.kind]) && (!graphQuery || normalize(node.label).includes(graphQuery))); const allowed = new Set(nodes.map((node:any) => String(node.id)));
            let links = allLinks.filter((link:any) => (enabledEdges[String(link.relation || link.kind)] ?? true) && Number(link.weight || 0) >= minimumWeight && allowed.has(sourceId(link)) && allowed.has(targetId(link)) && !collapsed.has(sourceId(link)) && !collapsed.has(targetId(link)));
            if (focusId && neighborDepth > 0) { const near = new Set([focusId]); for (let depth=0; depth<neighborDepth; depth += 1) { links.forEach((link:any) => { const source=sourceId(link),target=targetId(link); if (near.has(source)) near.add(target); if (near.has(target)) near.add(source); }); } nodes = nodes.filter((node:any) => near.has(String(node.id))); const ids = new Set(nodes.map((node:any) => String(node.id))); links = links.filter((link:any) => ids.has(sourceId(link)) && ids.has(targetId(link))); }
            return { nodes,links };
          };
          const renderSelection=()=>{selectionSection.badge.textContent=String(selectedNodeIds.size);selectionList.replaceChildren();if(!selectedNodeIds.size){const empty=document.createElement('p');empty.textContent='Click a node · Shift/⌘ click for multiple selection.';selectionList.appendChild(empty);return;}const clear=document.createElement('button');clear.type='button';clear.className='graph-selection-clear';clear.textContent='Clear selection';clear.onclick=()=>{selectedNodeIds.clear();renderSelection();graph?.refresh?.();};selectionList.appendChild(clear);for(const id of selectedNodeIds){const node=allNodes.find((candidate:any)=>String(candidate.id)===id);if(!node)continue;const item=document.createElement('button');item.type='button';item.className='graph-selection-item';setInlineTitle(item,node.label||id);item.title=plainInlineTitle(node.label||id);item.onclick=()=>{selectGraphNode(node);graph.centerAt(Number(node.x)||0,Number(node.y)||0,300);};selectionList.appendChild(item);}};
          const renderConcepts=()=>{const concepts=allNodes.filter((node:any)=>conceptKinds.has(nodeKind(node))).map((node:any)=>({node,count:Number(node.properties?.count||node.count||0)||degreeCache.get(String(node.id))||0})).sort((left,right)=>right.count-left.count||String(left.node.label).localeCompare(String(right.node.label)));conceptsSection.badge.textContent=String(concepts.length);conceptSidebar.replaceChildren();const list=document.createElement('div');list.className='graph-concept-list';concepts.forEach(({node,count})=>{const control=document.createElement('button');control.type='button';const label=document.createElement('span');label.textContent=String(node.label||'Untitled concept');const total=document.createElement('b');total.textContent=String(Number(node.properties?.vaultMatchCount||0)||count);control.append(label,total);control.onclick=()=>{layoutMode='concepts';layout.value='concepts';focusId=String(node.id);neighborDepth=Math.max(1,neighborDepth);selectedNodeIds.clear();selectedNodeIds.add(focusId);renderSelection();void unfoldConcept(node);graph.centerAt(Number(node.x)||0,Number(node.y)||0,400);graph.zoom(2.2,400);};list.appendChild(control);});conceptSidebar.appendChild(list);};
          const update = () => { refreshDegrees();if(hoveredNodeId)hoveredBranchIds=new Set([hoveredNodeId,...(neighborCache.get(hoveredNodeId)||[])]);const next = visibleData();renderedNodes=next.nodes;renderedLinks=next.links; count.textContent = `${next.nodes.length} nodes · ${next.links.length} links`; graph.graphData(next); applyLayout(); renderConcepts(); };
          const safe=(value:unknown)=>safeInlineTitleHtml(value);
          const slider = (label:string,min:number,max:number,value:number,step:number,onInput:(value:number)=>void) => { const wrap=document.createElement('label'); const text=document.createElement('span'); text.textContent=label; const input=document.createElement('input'); input.type='range'; input.min=String(min); input.max=String(max); input.step=String(step); input.value=String(value); const output=document.createElement('output'); output.textContent=String(value); input.addEventListener('input',() => { output.textContent=input.value; onInput(Number(input.value)); }); wrap.append(text,input,output); controls.appendChild(wrap); };
          const toggle = (label:string,checked:boolean,onChange:(checked:boolean)=>void) => { const wrap=document.createElement('label'); wrap.className='graph-switch'; const input=document.createElement('input'); input.type='checkbox'; input.checked=checked; const text=document.createElement('span'); text.textContent=label; input.addEventListener('change',() => onChange(input.checked)); wrap.append(input,text); controls.appendChild(wrap); };
          const button=(label:string,onClick:()=>void)=>{const control=document.createElement('button');control.type='button';control.textContent=label;control.addEventListener('click',onClick);controls.appendChild(control);return control;};
          const searchInput=document.createElement('input'); searchInput.type='search'; searchInput.className='graph-search'; searchInput.placeholder='Find node…'; searchInput.addEventListener('input',()=>{graphQuery=normalize(searchInput.value);update();}); controls.appendChild(searchInput);
          let loadReferenceGraph: (nextReferenceId: string) => Promise<void> = async () => undefined;
          let loadGlobalGraph: (collectionId?: string) => Promise<void> = async () => undefined;
          if(globalGraph){const scopeLabel=document.createElement('label');scopeLabel.className='graph-scope';const scopeText=document.createElement('span');scopeText.textContent='Scope';const scope=document.createElement('select');const all=document.createElement('option');all.value='';all.textContent='All references';scope.appendChild(all);payload.libraries.forEach((library)=>{const option=document.createElement('option');option.value=library.id;option.textContent=library.name;scope.appendChild(option);});scope.addEventListener('change',()=>void loadGlobalGraph(scope.value).catch((error)=>{count.textContent='Graph unavailable';inspector.textContent=error instanceof Error?error.message:'Could not load graph.';}));scopeLabel.append(scopeText,scope);controls.prepend(scopeLabel);}
          const showAbstract=(value:unknown,open=true)=>{const text=String(value||'').trim();abstractSidebar.replaceChildren();const paragraph=document.createElement('p');paragraph.textContent=text||'No abstract is available for this paper.';abstractSidebar.appendChild(paragraph);if(open)abstractSection.details.open=true;};
          const resetDiscoveryPanels=()=>{for(const mode of ['references','citations','similar'] as const)discoveryRequests[mode]+=1;referencesSection.badge.textContent='';citationsSection.badge.textContent='';similarSection.badge.textContent='';abstractSection.details.open=false;abstractSidebar.innerHTML='<p>Select a paper to read its abstract.</p>';referenceSidebar.innerHTML='<p>Select a paper to inspect its references.</p>';citationSidebar.innerHTML='<p>Open this section to find papers that cite the selection.</p>';similarSidebar.innerHTML='<p>Open this section to find related and structurally similar papers.</p>';};
          const renderDiscovery=async(mode:'references'|'citations'|'similar',node:any,sectionState:ReturnType<typeof section>,sidebar:HTMLElement)=>{const nodeId=String(node.id||''),request=++discoveryRequests[mode],referenceId=String(node.properties?.referenceId||''),openAlexId=String(node.properties?.openAlexId||'');if(mode==='references')sectionState.details.open=true;sidebar.innerHTML=`<p>Loading ${mode}…</p>`;try{const query=new URLSearchParams({nodeId,mode,maximum:'100'});if(referenceId)query.set('referenceId',referenceId);if(openAlexId)query.set('openAlexId',openAlexId);const {response,data}=await fetchConsoleJson('openalex',`paper ${mode}`,`/api/knowledge-graph/neighborhood?${query}`,{cache:'no-store'});if(request!==discoveryRequests[mode])return;if(!response.ok)throw new Error(data.error||`${mode} unavailable.`);const responseNodes=data.nodes||[];const responseEdges=(data.edges||[]).map((edge:any)=>({...edge,source:String(typeof edge.source==='object'?edge.source.id:edge.source),target:String(typeof edge.target==='object'?edge.target.id:edge.target)}));seedExpansion(nodeId,responseNodes,mode);mergeGraphData(responseNodes,responseEdges);node=allNodes.find((candidate:any)=>String(candidate.id)===nodeId)||node;node.properties={...(node.properties||{}),...(mode==='references'?{referenceCount:Number(data.total||0)}:mode==='citations'?{citedByCount:Number(data.total||0)}:{relatedCount:Number(data.total||0)})};const neighborIds=responseEdges.map((edge:any)=>edge.source===nodeId?edge.target:edge.target===nodeId?edge.source:'').filter(Boolean);const paperById=new Map(allNodes.map((candidate:any)=>[String(candidate.id),candidate]));const papers=[...new Map(neighborIds.map((id:string)=>{const paper=paperById.get(id);return paperKinds.has(nodeKind(paper||{}))?[id,paper]:null;}).filter(Boolean) as Array<[string,any]>).values()];update();sectionState.badge.textContent=String(Number(data.total||papers.length));sidebar.replaceChildren();const summary=document.createElement('p');summary.className='graph-reference-summary';const source=String(data.source||'catalog').replaceAll('+',' + ');summary.textContent=`${data.total||papers.length} ${mode}${data.truncated?` · showing ${papers.length}`:''} · ${source}${data.warning?' · OpenAlex unavailable':''}`;sidebar.appendChild(summary);if(!papers.length){const empty=document.createElement('p');empty.textContent=mode==='references'?'No parsed or OpenAlex references are available yet.':mode==='citations'?'No citing papers are available yet.':'No similar papers are available yet.';sidebar.appendChild(empty);return;}papers.forEach((paper:any)=>{const control=document.createElement('button');control.type='button';const title=document.createElement('span');setInlineTitle(title,paper.label||'Untitled paper');const meta=document.createElement('small');const year=String(paper.properties?.year||'').trim(),refs=Number(paper.properties?.referenceCount||0),citations=Number(paper.properties?.citedByCount||0);meta.textContent=[year,refs?`${refs} refs`:'',citations?`${citations} citations`:''].filter(Boolean).join(' · ')||String(paper.properties?.openAlexId||'bibliography');control.append(title,meta);control.onclick=()=>selectGraphNode(paper);sidebar.appendChild(control);});}catch(error){if(request!==discoveryRequests[mode])return;sectionState.badge.textContent='!';sidebar.innerHTML=`<p class="graph-error">${safe(error instanceof Error?error.message:`${mode} unavailable.`)}</p>`;}};
          const renderReferences=(node:any)=>renderDiscovery('references',node,referencesSection,referenceSidebar);
          const renderPaper=async(node:any)=>{selectionSection.details.open=true;activeDiscoveryNode=node;resetDiscoveryPanels();const id=String(node.properties?.referenceId||''),localReference=references.get(id),openAlexId=String(node.properties?.openAlexId||'');inspector.innerHTML=`<div class="eyebrow">${safe(node.kind)}</div><h3>${safe(node.label)}</h3><p>${safe(openAlexId||[node.properties?.authors?.join?.(', '),node.properties?.year].filter(Boolean).join(' · ')||'Catalog item')}</p>`;if(globalGraph){if(id){const actions=document.createElement('div');actions.className='graph-inspector-actions';const open=document.createElement('button');open.type='button';open.textContent='Open document';open.onclick=()=>controller.openDocument(id);actions.appendChild(open);inspector.appendChild(actions);}return;}showAbstract(node.properties?.abstract||localReference?.abstract);void renderReferences(node);if(citationsSection.details.open)void renderDiscovery('citations',node,citationsSection,citationSidebar);if(similarSection.details.open)void renderDiscovery('similar',node,similarSection,similarSidebar);if(!id){if(openAlexId)inspector.insertAdjacentHTML('beforeend',`<p><a href="https://openalex.org/${encodeURIComponent(openAlexId)}" target="_blank" rel="noreferrer">Open in OpenAlex ↗</a></p>`);return;}const response=await fetch(`/api/papers/${encodeURIComponent(id)}`);const data=await response.json();if(!response.ok){inspector.insertAdjacentHTML('beforeend',`<p class="graph-error">${safe(data.error||'Paper details unavailable.')}</p>`);return;}const paper=data.paper;const work=(paper.openAlexWork||{}) as any;if(work.id){node.properties={...(node.properties||{}),openAlexId:work.id,citedByCount:work.citedByCount,referenceCount:work.referencedWorkIds?.length,authors:work.authors?.map?.((author:any)=>author.name),abstract:work.abstract,year:work.publicationYear};}showAbstract(work.abstract||data.reference?.abstract||node.properties?.abstract||localReference?.abstract);const workTopics=(Array.isArray(work.topics)?work.topics:[]).slice(0,4).map((topic:any)=>String(topic?.name||'')).filter(Boolean);const workType=String(work.type||data.reference?.type||''),workVenue=String(work.venue?.name||''),workYear=work.publicationYear?String(work.publicationYear):'';inspector.insertAdjacentHTML('beforeend',`<dl><dt>Status</dt><dd>${safe(paper.resolutionStatus)}</dd><dt>Method</dt><dd>${safe(paper.resolutionMethod||'—')}</dd><dt>Confidence</dt><dd>${Math.round(Number(paper.resolutionConfidence||0)*100)}%</dd>${workType?`<dt>Type</dt><dd>${safe(workType)}</dd>`:''}${workTopics.length?`<dt>Topics</dt><dd>${workTopics.map((topic:string)=>safe(topic)).join(' · ')}</dd>`:''}${workVenue?`<dt>Venue</dt><dd>${safe(workVenue)}</dd>`:''}${workYear?`<dt>Year</dt><dd>${safe(workYear)}</dd>`:''}</dl>`);const actions=document.createElement('div');actions.className='graph-inspector-actions';const enrich=document.createElement('button');enrich.textContent='Enrich this paper with OpenAlex';enrich.onclick=async()=>{enrich.disabled=true;const result=await fetch(`/api/papers/${encodeURIComponent(id)}/enrich`,{method:'POST'});enrich.textContent=result.ok?'Queued':'Could not queue';};const expand=document.createElement('button');expand.textContent='Refresh this paper graph';expand.onclick=async()=>{expand.disabled=true;expand.textContent='Refreshing…';const result=await fetch('/api/knowledge-graph/expand',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({paperId:id})});if(result.ok){await loadReferenceGraph(id);expand.textContent='Refreshed';}else{const error=await result.json().catch(()=>({}));expand.textContent=error.error||'Refresh failed';expand.disabled=false;}};actions.append(enrich,expand);inspector.appendChild(actions);};
          citationsSection.details.addEventListener('toggle',()=>{if(citationsSection.details.open&&activeDiscoveryNode)void renderDiscovery('citations',activeDiscoveryNode,citationsSection,citationSidebar);});
          similarSection.details.addEventListener('toggle',()=>{if(similarSection.details.open&&activeDiscoveryNode)void renderDiscovery('similar',activeDiscoveryNode,similarSection,similarSidebar);});
          const normalizedNodeKind=nodeKind;
          const connectedCorpusPapers=(node:any)=>{const ids=new Set((Array.isArray(node.properties?.itemIds)?node.properties.itemIds:[]).map(String));return allNodes.filter((candidate:any)=>paperKinds.has(nodeKind(candidate))&&ids.has(String(candidate.properties?.referenceId||''))).sort((left:any,right:any)=>nodeRelevance(right)-nodeRelevance(left));};
          const renderCorpusGroupNode=(node:any,label:string)=>{selectionSection.details.open=true;activeDiscoveryNode=null;resetDiscoveryPanels();const papers=connectedCorpusPapers(node);inspector.innerHTML=`<div class="eyebrow">${safe(label)}</div><h3>${safe(node.label)}</h3><p>${papers.length} connected item${papers.length===1?'':'s'}</p>`;const list=document.createElement('div');list.className='graph-concept-papers';papers.slice(0,120).forEach((paper:any)=>{const control=document.createElement('button');control.type='button';setInlineTitle(control,paper.label||'Untitled item');control.title=plainInlineTitle(paper.label||'');control.onclick=()=>selectGraphNode(paper);control.ondblclick=()=>{const id=String(paper.properties?.referenceId||'');if(id)controller.openDocument(id);};list.appendChild(control);});inspector.appendChild(list);};
          const renderConceptNode=(node:any)=>{if(globalGraph){renderCorpusGroupNode(node,'Concept');return;}selectionSection.details.open=true;activeDiscoveryNode=null;resetDiscoveryPanels();const nodeId=String(node.id);const paperIds=new Set<string>();allLinks.forEach((link:any)=>{if(sourceId(link)===nodeId)paperIds.add(targetId(link));if(targetId(link)===nodeId)paperIds.add(sourceId(link));});const papers=allNodes.filter((candidate:any)=>paperIds.has(String(candidate.id))&&paperKinds.has(nodeKind(candidate))).sort((left:any,right:any)=>nodeRelevance(right)-nodeRelevance(left));inspector.innerHTML=`<div class="eyebrow">Concept</div><h3>${safe(node.label)}</h3><p>${papers.length} connected paper${papers.length===1?'':'s'}</p>`;const list=document.createElement('div');list.className='graph-concept-papers';papers.forEach((paper:any)=>{const control=document.createElement('button');control.type='button';setInlineTitle(control,paper.label||'Untitled paper');control.title=plainInlineTitle(paper.label||'');control.onclick=()=>selectGraphNode(paper);list.appendChild(control);});inspector.appendChild(list);};
          const unfoldConcept=async(node:any)=>{if(globalGraph){renderConceptNode(node);graph?.refresh?.();return;}const keyword=String(node.properties?.keyword||node.label||'');const matches=referencesSharingKeyword(payload.references,keyword);node.properties={...(node.properties||{}),vaultMatchCount:matches.length};const nodes:any[]=[],edges:any[]=[];for(const reference of matches.slice(0,250)){let paper=allNodes.find((candidate:any)=>String(candidate.properties?.referenceId||'')===reference.id);if(!paper){paper={id:`paper:local:${reference.id}`,kind:'paper',label:reference.title,properties:{referenceId:reference.id,local:true,year:reference.year}};nodes.push(paper);}edges.push({id:`keyword:${reference.id}:${encodeURIComponent(normalizeGraphKeyword(keyword))}`,source:String(paper.id),target:String(node.id),relation:'has-topic',weight:1,properties:{directed:true,evidence:{method:'vault-keyword'},provenance:{source:'catalog'}}});}try{const response=await fetch(`/api/knowledge-graph/neighborhood?nodeId=${encodeURIComponent(String(node.id))}&mode=concept&maximum=100`,{cache:'no-store'});if(response.ok){const data=await response.json();nodes.push(...(data.nodes||[]));edges.push(...(data.edges||[]));}}catch{}mergeGraphData(nodes,edges);update();renderConceptNode(allNodes.find((candidate:any)=>String(candidate.id)===String(node.id))||node);graph?.refresh?.();};
          const selectGraphNode=(node:any,event?:MouseEvent)=>{const id=String(node.id);const multiple=Boolean(event?.shiftKey||event?.metaKey||event?.ctrlKey);if(!multiple)selectedNodeIds.clear();if(multiple&&selectedNodeIds.has(id))selectedNodeIds.delete(id);else selectedNodeIds.add(id);focusId=id;if(paperKinds.has(nodeKind(node)))hierarchyRootId=id;let structureChanged=false;if(folding){if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);structureChanged=true;}renderSelection();if(structureChanged)update();else graph?.refresh?.();if(!selectedNodeIds.has(id))return;if(conceptKinds.has(nodeKind(node)))void unfoldConcept(node);else if(paperKinds.has(nodeKind(node)))void renderPaper(node);else if(globalGraph&&authorKinds.has(nodeKind(node)))renderCorpusGroupNode(node,'Author');else if(globalGraph&&emergenceKinds.has(nodeKind(node)))renderCorpusGroupNode(node,'Emerging language');else{activeDiscoveryNode=null;resetDiscoveryPanels();}};
          const nodeColor=(node:any)=>{const kind=normalizedNodeKind(node);if(['concept','topic','relatedconcept'].includes(kind))return'#b07a3c';if(['emergence','emerging-language'].includes(kind))return'#a15f78';if(['person','author','editor','composer','performer'].includes(kind))return'#4f8265';if(['paper','work','document','publication','article','ebook'].includes(kind))return'#657c9f';if(['institution','organization','publisher','venue','journal'].includes(kind))return'#8b628d';if(['place','location','geographicregion'].includes(kind))return'#b35f58';if(['collection'].includes(kind))return'#d1a73b';if(['method','instrument','system'].includes(kind))return'#4d8c93';return'#7f837d';};
          const polygon=(ctx:CanvasRenderingContext2D,x:number,y:number,radius:number,sides:number,rotation=-Math.PI/2)=>{for(let index=0;index<sides;index+=1){const angle=rotation+(index*Math.PI*2)/sides;const px=x+Math.cos(angle)*radius,py=y+Math.sin(angle)*radius;if(index===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);}ctx.closePath();};
          const conceptCloudColor=(node:any)=>{let hash=0;for(const character of String(node.label||node.id||''))hash=(hash*31+character.charCodeAt(0))|0;return `hsl(${Math.abs(hash)%360} 31% 49%)`;};
          const conceptCloudPath=(ctx:CanvasRenderingContext2D,cx:number,cy:number,rx:number,ry:number,index:number,scale=1)=>{ctx.beginPath();if(index<=.52){ctx.ellipse(cx,cy,rx*scale,ry*scale,0,0,Math.PI*2);return;}const points=12,angularity=Math.min(.18,(index-.5)*.4);for(let point=0;point<points;point+=1){const angle=-Math.PI/2+point*Math.PI*2/points,spike=point%2===0?1+angularity:1-angularity*.65,x=cx+Math.cos(angle)*rx*scale*spike,y=cy+Math.sin(angle)*ry*scale*spike;if(point===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.closePath();};
          const drawConceptClouds=(ctx:CanvasRenderingContext2D,scale:number)=>{if(!showConceptClouds||!renderedNodes.length)return;const visibleById=new Map(renderedNodes.map((node:any)=>[String(node.id),node])),membersByConcept=new Map<string,Map<string,any>>();for(const concept of renderedNodes.filter((node:any)=>conceptKinds.has(nodeKind(node))))membersByConcept.set(String(concept.id),new Map([[String(concept.id),concept]]));for(const link of renderedLinks){const source=sourceId(link),target=targetId(link),sourceNode=visibleById.get(source),targetNode=visibleById.get(target);if(sourceNode&&conceptKinds.has(nodeKind(sourceNode))&&targetNode&&paperKinds.has(nodeKind(targetNode)))membersByConcept.get(source)?.set(target,targetNode);if(targetNode&&conceptKinds.has(nodeKind(targetNode))&&sourceNode&&paperKinds.has(nodeKind(sourceNode)))membersByConcept.get(target)?.set(source,sourceNode);}for(const [conceptId,members] of membersByConcept){const concept=visibleById.get(conceptId),positions=[...members.values()].map((node:any)=>({x:Number(node.x),y:Number(node.y)})).filter((position)=>Number.isFinite(position.x)&&Number.isFinite(position.y));if(!concept||positions.length<2)continue;const minX=Math.min(...positions.map((position)=>position.x)),maxX=Math.max(...positions.map((position)=>position.x)),minY=Math.min(...positions.map((position)=>position.y)),maxY=Math.max(...positions.map((position)=>position.y)),cx=(minX+maxX)/2,cy=(minY+maxY)/2,padding=Math.max(28,46/Math.max(.55,scale)),rx=Math.max(48,(maxX-minX)*.63+padding),ry=Math.max(38,(maxY-minY)*.63+padding),index=conceptKikiBoubaIndex(concept.label,concept.properties||{}),color=conceptCloudColor(concept);ctx.save();conceptCloudPath(ctx,cx,cy,rx,ry,index);ctx.globalAlpha=.13;ctx.fillStyle=color;ctx.fill();ctx.globalAlpha=.3;ctx.strokeStyle=color;ctx.lineWidth=Math.max(.7,1.1/Math.max(.5,scale));ctx.stroke();conceptCloudPath(ctx,cx,cy,rx,ry,index,.72);ctx.globalAlpha=.18;ctx.setLineDash([Math.max(2,4/Math.max(.5,scale)),Math.max(2,5/Math.max(.5,scale))]);ctx.stroke();ctx.setLineDash([]);if(scale>.42){ctx.globalAlpha=.38;ctx.fillStyle=color;ctx.font=`600 ${Math.max(7,9/Math.max(.8,scale))}px "Helvetica Neue",Helvetica,Arial,sans-serif`;ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(plainInlineTitle(concept.label||''),cx,cy-ry+Math.max(10,13/Math.max(.7,scale)));}ctx.restore();}};
          const drawNode=(node:any,ctx:CanvasRenderingContext2D,scale:number)=>{
            const id=String(node.id),x=Number(node.x)||0,y=Number(node.y)||0,kind=normalizedNodeKind(node),radius=nodeRadius(node),selected=selectedNodeIds.has(id),branchActive=!hoveredNodeId||hoveredBranchIds.has(id),hovered=hoveredNodeId===id;
            ctx.save();ctx.globalAlpha=branchActive?1:.12;
            if(selected||hovered){ctx.shadowColor=selected?'#d48738':'#4f8265';ctx.shadowBlur=Math.max(8,13/Math.max(scale,.4));}
            ctx.beginPath();
            if(['concept','topic','relatedconcept'].includes(kind))ctx.rect(x-radius,y-radius,radius*2,radius*2);
            else if(['paper','work','document','publication','article','ebook'].includes(kind))polygon(ctx,x,y,radius*1.25,4,0);
            else if(['institution','organization','publisher','venue','journal'].includes(kind))polygon(ctx,x,y,radius*1.15,6);
            else if(['place','location','geographicregion'].includes(kind))polygon(ctx,x,y,radius*1.2,3);
            else if(['method','instrument','system'].includes(kind))polygon(ctx,x,y,radius*1.15,5);
            else ctx.arc(x,y,radius,0,Math.PI*2);
            ctx.fillStyle=nodeColor(node);ctx.fill();ctx.shadowBlur=0;ctx.lineWidth=Math.max(.7,1/Math.max(scale,.2));ctx.strokeStyle='rgba(20,30,25,.72)';ctx.stroke();
            if(selected||hovered){ctx.beginPath();ctx.arc(x,y,radius+5,0,Math.PI*2);ctx.lineWidth=Math.max(2.2,3/Math.max(scale,.3));ctx.strokeStyle=selected?'#d48738':'#4f8265';ctx.stroke();}
            if(kind==='collection'){ctx.beginPath();ctx.arc(x,y,radius*.55,0,Math.PI*2);ctx.stroke();}
            const lines=nodeLabelLines(node);if(!lines.length){ctx.restore();return;}
            let vectorX=0,vectorY=0;for(const neighborId of neighborCache.get(id)||[]){const neighbor=nodeCache.get(neighborId);if(!neighbor)continue;const dx=Number(neighbor.x)-x,dy=Number(neighbor.y)-y,length=Math.hypot(dx,dy)||1;vectorX+=dx/length;vectorY+=dy/length;}
            const placement=graphLabelPlacement(vectorX,vectorY),fontSize=Math.max(7,Math.min(11,10/Math.max(.75,scale))),lineHeight=fontSize*1.18,paddingX=Math.max(2,3/Math.max(.75,scale)),paddingY=Math.max(2,2.5/Math.max(.75,scale));ctx.font=`500 ${fontSize}px "Helvetica Neue",Helvetica,Arial,sans-serif`;
            const width=Math.max(...lines.map((line)=>ctx.measureText(line).width))+paddingX*2,height=lines.length*lineHeight+paddingY*2,gap=Math.max(4,5/Math.max(.75,scale));let boxX=x-width/2,boxY=y+radius+gap;if(placement==='above')boxY=y-radius-gap-height;else if(placement==='left'){boxX=x-radius-gap-width;boxY=y-height/2;}else if(placement==='right'){boxX=x+radius+gap;boxY=y-height/2;}
            const styles=getComputedStyle(document.documentElement),paper=styles.getPropertyValue('--paper').trim()||'#f1efe6',ink=styles.getPropertyValue('--ink').trim()||'#263129',line=styles.getPropertyValue('--line').trim()||'rgba(20,30,25,.22)';ctx.globalAlpha=branchActive ? .96 : .1;ctx.fillStyle=paper;ctx.fillRect(boxX,boxY,width,height);ctx.globalAlpha=branchActive ? 1 : .12;ctx.strokeStyle=selected?'#d48738':hovered?'#4f8265':line;ctx.lineWidth=selected||hovered?Math.max(1.6,2/Math.max(scale,.3)):Math.max(.45,.7/Math.max(scale,.3));ctx.strokeRect(boxX,boxY,width,height);ctx.fillStyle=ink;ctx.textAlign='center';ctx.textBaseline='middle';lines.forEach((text,index)=>ctx.fillText(text,boxX+width/2,boxY+paddingY+lineHeight*(index+.5)));ctx.restore();
          };
          const hoverGraphNode=(node:any|null)=>{hoveredNodeId=node?String(node.id):null;hoveredBranchIds=hoveredNodeId?new Set([hoveredNodeId,...(neighborCache.get(hoveredNodeId)||[])]):new Set();stage.style.cursor=node?'pointer':'';graph?.refresh?.();};
          graph = new ForceGraph(stage)
            .backgroundColor('rgba(0,0,0,0)')
            .nodeId('id')
            .nodeLabel((node:any)=>{if(!paperKinds.has(nodeKind(node)))return safe(node.label||'');const meta=paperMeta(node);return `<strong>${safe(node.label||'Untitled paper')}</strong><br>${safe(meta.author)} · ${safe(meta.year)}`;})
            .nodeRelSize(5)
            .linkColor((link:any)=>!hoveredNodeId?'rgba(110,120,115,.34)':sourceId(link)===hoveredNodeId||targetId(link)===hoveredNodeId?'rgba(79,130,101,.92)':'rgba(110,120,115,.07)')
            .linkWidth((link:any)=>{const base=Math.max(.35,Math.min(1.2,.4+Number(link.weight||0)*.35));return hoveredNodeId&&(sourceId(link)===hoveredNodeId||targetId(link)===hoveredNodeId)?Math.max(2,base*2):hoveredNodeId ? .2 : base;})
            .linkDirectionalArrowLength((link:any)=>String(link.relation||link.kind)==='cites'?3:0)
            .linkDirectionalArrowRelPos(1)
            .nodeCanvasObjectMode(()=>'replace')
            .nodeCanvasObject(drawNode)
            .onRenderFramePre(drawConceptClouds)
            .onNodeHover(hoverGraphNode)
            .onNodeClick((node:any,event:MouseEvent)=>selectGraphNode(node,event))
            .onBackgroundClick(()=>{selectedNodeIds.clear();focusId=null;hierarchyRootId=null;activeDiscoveryNode=null;renderSelection();resetDiscoveryPanels();inspector.innerHTML='<p>Select a paper or association to inspect its evidence.</p>';if(neighborDepth>0)update();else graph?.refresh?.();})
            .onLinkClick(async(link:any)=>{const edgeId=String(link.id||'');if(!edgeId)return;selectionSection.details.open=true;if(globalGraph){const source=nodeCache.get(sourceId(link)),target=nodeCache.get(targetId(link)),itemIds=Array.isArray(link.properties?.itemIds)?link.properties.itemIds:[];inspector.innerHTML=`<div class="eyebrow">Corpus association</div><h3>${safe(source?.label||sourceId(link))} → ${safe(target?.label||targetId(link))}</h3><dl><dt>Relation</dt><dd>${safe(link.relation||link.kind||'related')}</dd><dt>Shared items</dt><dd>${Number(link.weight||itemIds.length||0)}</dd><dt>Source</dt><dd>Catalog corpus</dd></dl>`;return;}inspector.innerHTML='<p>Loading evidence…</p>';const response=await fetch(`/api/knowledge-graph/association?edgeId=${encodeURIComponent(edgeId)}`);const data=await response.json();if(!response.ok){inspector.innerHTML=`<p class="graph-error">${safe(data.error||'Evidence unavailable.')}</p>`;return;}const edge=data.association,evidence=edge.properties?.evidence||{},provenance=edge.properties?.provenance||{};inspector.innerHTML=`<div class="eyebrow">Association evidence</div><h3>${safe(edge.sourceLabel)} → ${safe(edge.targetLabel)}</h3><dl><dt>Relation</dt><dd>${safe(edge.kind)}</dd><dt>Weight</dt><dd>${Number(edge.weight).toFixed(3)}</dd><dt>Method</dt><dd>${safe(evidence.method||'—')}</dd><dt>Count</dt><dd>${safe(evidence.count??'—')}</dd><dt>Source</dt><dd>${safe(provenance.source||'—')}</dd><dt>Generated</dt><dd>${safe(provenance.generatedAt||edge.createdAt||'—')}</dd></dl>${evidence.description?`<p>${safe(evidence.description)}</p>`:''}`;});
          graph.graphData({nodes:allNodes,links:allLinks});
          renderSelection();
          applyLayout();
          slider('Repulsion',100,GRAPH_LAYOUT_DEFAULTS.maximumRepulsion,GRAPH_LAYOUT_DEFAULTS.repulsion,25,(value) => { repulsion=value;applyLayout(); });
          slider('Distance',40,GRAPH_LAYOUT_DEFAULTS.maximumDistance,GRAPH_LAYOUT_DEFAULTS.distance,4,(value) => { linkDistance=value;applyLayout(); });
          slider('Gravity',0,.5,.08,.01,(value) => { graph.d3Force('center')?.strength?.(value); graph.d3ReheatSimulation(); });
          slider('Stability',.35,.9,stability,.05,(value) => { stability=value;graph.d3VelocityDecay(value); });
          slider('Neighbors',0,4,0,1,(value) => { neighborDepth=value; update(); });
          slider('Min strength',0,1,0,.05,(value) => { minimumWeight=value; update(); });
          toggle('Fold on click',false,(checked) => { folding=checked; });
          toggle('Concept clouds',true,(checked) => { showConceptClouds=checked;graph?.refresh?.(); });
          const layoutLabel=document.createElement('label');layoutLabel.className='graph-scope';const layoutText=document.createElement('span');layoutText.textContent='Layout';const layout=document.createElement('select');[['relevance','By relevance'],['concepts','By concepts']].forEach(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;layout.appendChild(option);});layout.onchange=()=>{layoutMode=layout.value as 'relevance'|'concepts';applyLayout();};layoutLabel.append(layoutText,layout);controls.appendChild(layoutLabel);
          ([['Papers','paper'],['Authors','author'],['Topics','topic'],['Venues','venue'],['Institutions','institution'],['Collections','collection']] as Array<[string,string]>).forEach(([label,key]) => toggle(label,enabled[key]??true,(checked) => { enabled[key]=checked; update(); }));
          if(globalGraph)toggle('Emerging language',enabled.emergence,(checked)=>{enabled.emergence=checked;update();});
          ([['Citations','cites'],['Related papers','related-to'],['Coupling','bibliographic-coupling'],['Co-citation','co-citation'],['Shared author','shared-author'],['Shared topic','shared-topic']] as Array<[string,string]>).forEach(([label,key]) => toggle(label,true,(checked) => { enabledEdges[key]=checked; update(); }));
          button('Reset',()=>{focusId=null;hierarchyRootId=null;hoverGraphNode(null);collapsed.clear();selectedNodeIds.clear();activeDiscoveryNode=null;renderSelection();resetDiscoveryPanels();searchInput.value='';graphQuery='';update();graph.zoomToFit(350,40);});
          if(!globalGraph){const refreshSources=button('Refresh current paper graph',()=>{void (async()=>{if(!currentGraphReferenceId)return;refreshSources.disabled=true;refreshSources.textContent='Refreshing…';try{const response=await fetch('/api/knowledge-graph/expand',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({paperId:currentGraphReferenceId})});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Could not refresh graph sources.');await loadReferenceGraph(currentGraphReferenceId);refreshSources.textContent=result.warning==='openalex_not_configured'?'Bibliography refreshed':'Paper graph refreshed';}catch(error){refreshSources.textContent=error instanceof Error?error.message:'Refresh failed';}finally{refreshSources.disabled=false;}})();});}
          const importInput=document.createElement('input');importInput.type='file';importInput.accept='.pdf,application/pdf';importInput.hidden=true;importInput.onchange=()=>{const file=importInput.files?.[0];if(file)void ingestDocument(file);};controls.appendChild(importInput);button('Import PDF',()=>importInput.click());
          loadReferenceGraph=async(nextReferenceId:string)=>{currentGraphReferenceId=nextReferenceId;const nextReference=references.get(nextReferenceId);count.textContent='Loading…';graphKind.textContent='Document graph';setInlineTitle(graphScope,nextReference?.title||'Unknown document');const response=await fetch(`/api/knowledge-graph?paperId=${encodeURIComponent(nextReferenceId)}`,{cache:'no-store'});const next=await response.json();if(!response.ok)throw new Error(next.error||'Could not load graph.');allNodes.splice(0,allNodes.length,...(next.nodes||[]).map((node:any)=>({...node,classification:node.kind||'automatic'})));allLinks.splice(0,allLinks.length,...(next.edges||[]).map((edge:any,index:number)=>({...edge,id:edge.id||`auto-edge:${index}`})));addLocalKeywordSeeds(nextReferenceId);focusId=null;hierarchyRootId=null;hoverGraphNode(null);collapsed.clear();selectedNodeIds.clear();activeDiscoveryNode=null;renderSelection();resetDiscoveryPanels();inspector.innerHTML=next.focus?.found===false?'<div class="eyebrow">Local graph</div><p>Vault keywords are available. Resolve or refresh this paper to add citations and OpenAlex topics.</p>':'<p>Select a paper or association to inspect its evidence.</p>';update();window.requestAnimationFrame(()=>graph.zoomToFit(350,40));};
          loadGlobalGraph=async(collectionId='')=>{count.textContent='Loading…';const collection=payload.libraries.find((library)=>library.id===collectionId);graphKind.textContent='Knowledge graph';graphScope.textContent=collection?.name||'All references';const query=new URLSearchParams();if(collectionId)query.set('collectionId',collectionId);const response=await fetch(`/api/knowledge-graph/corpus?${query}`,{cache:'no-store'});const next=await response.json();if(!response.ok)throw new Error(next.error||'Could not load knowledge graph.');allNodes.splice(0,allNodes.length,...(next.nodes||[]).map((node:any)=>({...node,classification:node.kind||'automatic'})));allLinks.splice(0,allLinks.length,...(next.edges||[]).map((edge:any,index:number)=>({...edge,id:edge.id||`corpus-edge:${index}`})));focusId=null;hierarchyRootId=null;hoverGraphNode(null);collapsed.clear();selectedNodeIds.clear();activeDiscoveryNode=null;renderSelection();resetDiscoveryPanels();inspector.innerHTML=next.nodes?.length?'<p>Select a concept, item, author or emerging phrase to inspect its connected corpus.</p>':'<div class="eyebrow">Empty scope</div><p>This collection has no concepts yet.</p>';update();window.requestAnimationFrame(()=>graph.zoomToFit(350,40));};
          graphDocumentChange=((event:CustomEvent<{referenceId?:string}>)=>{const nextReferenceId=event.detail?.referenceId;if(nextReferenceId)void loadReferenceGraph(nextReferenceId).catch((error)=>{count.textContent='Graph unavailable';inspector.innerHTML=`<p class="graph-error">${safe(error instanceof Error?error.message:'Could not load graph.')}</p>`;});}) as EventListener;
          if(!globalGraph)window.addEventListener('seshat:active-reference-changed',graphDocumentChange);
          resizeGraph = new ResizeObserver(([entry]) => graph.width(entry.contentRect.width).height(entry.contentRect.height)); resizeGraph.observe(stage);if(data.focus?.requested&&data.focus?.found===false)inspector.innerHTML='<div class="eyebrow">No graph yet</div><p>Use Refresh current paper graph to build connections from this paper’s bibliography, citations, and related works.</p>'; update();
        }).catch((error) => { count.textContent='Graph unavailable'; stage.textContent=error instanceof Error ? error.message : 'Could not load graph.'; });
        return;
      }
      if (false && kind === 'graph') {
        element.classList.remove('future-tool-pod');
        element.classList.add('graph-tool-pod');
        element.style.display = 'flex';
        element.style.flexDirection = 'column';
        element.style.height = '100%';
        element.style.overflow = 'hidden';
        element.style.background = 'var(--paper)';

        const header = document.createElement('header');
        header.className = 'pod-heading';
        header.style.padding = '12px 16px';
        header.style.borderBottom = '1px solid var(--line)';
        header.style.display = 'flex';
        header.style.justifyContent = 'space-between';
        header.style.alignItems = 'center';

        const titleDiv = document.createElement('div');
        const titleLabel = document.createElement('div');
        titleLabel.className = 'eyebrow';
        titleLabel.textContent = reference ? 'Document Graph' : 'Global Graph';
        const titleH2 = document.createElement('h2');
        titleH2.style.margin = '4px 0 0';
        titleH2.style.fontSize = '15px';
        titleH2.style.fontFamily = 'Georgia, serif';
        setInlineTitle(titleH2,reference?.title || 'All catalogued knowledge');
        titleDiv.append(titleLabel, titleH2);

        const countSpan = document.createElement('span');
        countSpan.style.fontSize = '11px';
        countSpan.style.color = 'var(--muted)';
        countSpan.textContent = 'Loading graph...';

        header.append(titleDiv, countSpan);
        addMobileCloseButton(header, panelId);
        element.appendChild(header);

        const container = document.createElement('div');
        container.style.flex = '1';
        container.style.position = 'relative';
        container.style.overflow = 'hidden';
        element.appendChild(container);

        const url = referenceId ? `/api/library/${referenceId}/graph` : '/api/library/graph';
        void fetch(url).then(r => r.json()).then(data => {
          if (disposed) return;
          const nodes = (data.nodes || []) as any[];
          const edges = (data.edges || []) as any[];
          countSpan.textContent = `${nodes.length} nodes · ${edges.length} edges`;

          if (!nodes.length) {
            container.innerHTML = `<div class="graph-empty" style="padding:40px;text-align:center;color:var(--muted);font-family:monospace;font-size:12px;">No entities or relationships found.</div>`;
            return;
          }

          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('width', '100%');
          svg.setAttribute('height', '100%');
          svg.style.display = 'block';
          container.appendChild(svg);

          const rect = container.getBoundingClientRect();
          const width = rect.width || 600;
          const height = rect.height || 400;
          svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

          const simNodes = nodes.map((n: any) => ({
            ...n,
            x: width / 2 + (Math.random() - 0.5) * 150,
            y: height / 2 + (Math.random() - 0.5) * 150,
            vx: 0,
            vy: 0
          }));

          const nodeMap = new Map(simNodes.map((n: any) => [n.id, n]));
          const links = edges.map((e: any) => ({
            ...e,
            sourceNode: nodeMap.get(e.source),
            targetNode: nodeMap.get(e.target)
          })).filter((l: any) => l.sourceNode && l.targetNode);

          const colors: Record<string, string> = {
            document: '#a855f7',
            person: '#3b82f6',
            concept: '#10b981',
            organization: '#f59e0b',
            place: '#ec4899',
            method: '#06b6d4',
            chunk: '#64748b'
          };

          const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
          const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
          marker.setAttribute('id', 'arrow-pod');
          marker.setAttribute('viewBox', '0 0 10 10');
          marker.setAttribute('refX', '18');
          marker.setAttribute('refY', '5');
          marker.setAttribute('markerWidth', '6');
          marker.setAttribute('markerHeight', '6');
          marker.setAttribute('orient', 'auto-start-reverse');
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
          path.setAttribute('fill', '#cbd5e1');
          marker.appendChild(path);
          defs.appendChild(marker);
          svg.appendChild(defs);

          const viewport = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          svg.appendChild(viewport);

          const linkGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          viewport.appendChild(linkGroup);
          const nodeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          viewport.appendChild(nodeGroup);

          const linkElements = links.map((link: any) => {
            const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            line.setAttribute('stroke', '#cbd5e1');
            line.setAttribute('stroke-width', '1.5');
            line.setAttribute('marker-end', 'url(#arrow-pod)');
            linkGroup.appendChild(line);
            return { line, link };
          });

          const nodeElements = simNodes.map((node: any) => {
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            g.style.cursor = 'grab';

            const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            circle.setAttribute('r', node.kind === 'document' ? '12' : '8');
            circle.setAttribute('fill', colors[node.kind] || '#94a3b8');
            circle.setAttribute('stroke', '#ffffff');
            circle.setAttribute('stroke-width', '2');
            g.appendChild(circle);

            const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            text.textContent = node.label;
            text.setAttribute('dx', '14');
            text.setAttribute('dy', '4');
            text.setAttribute('font-size', '10px');
            text.setAttribute('fill', '#334155');
            text.setAttribute('font-weight', '500');
            text.setAttribute('font-family', 'system-ui, sans-serif');
            g.appendChild(text);

            nodeGroup.appendChild(g);
            return { g, node };
          });

          const iterations = 80;
          const k = 0.05;
          const rep = 400;

          for (let it = 0; it < iterations; it++) {
            for (let i = 0; i < simNodes.length; i++) {
              for (let j = i + 1; j < simNodes.length; j++) {
                const n1 = simNodes[i];
                const n2 = simNodes[j];
                const dx = n2.x - n1.x;
                const dy = n2.y - n1.y;
                const dist = Math.sqrt(dx * dx + dy * dy) || 1;
                if (dist < 200) {
                  const force = rep / (dist * dist);
                  const fx = (dx / dist) * force;
                  const fy = (dy / dist) * force;
                  n1.vx -= fx;
                  n1.vy -= fy;
                  n2.vx += fx;
                  n2.vy += fy;
                }
              }
            }

            for (const link of links) {
              const n1 = link.sourceNode;
              const n2 = link.targetNode;
              const dx = n2.x - n1.x;
              const dy = n2.y - n1.y;
              const dist = Math.sqrt(dx * dx + dy * dy) || 1;
              const restLen = 60;
              const force = k * (dist - restLen);
              const fx = (dx / dist) * force;
              const fy = (dy / dist) * force;
              n1.vx += fx;
              n1.vy += fy;
              n2.vx -= fx;
              n2.vy -= fy;
            }

            for (const node of simNodes) {
              const dx = width / 2 - node.x;
              const dy = height / 2 - node.y;
              node.vx += dx * 0.01;
              node.vy += dy * 0.01;
              node.x += node.vx;
              node.y += node.vy;
              node.vx *= 0.65;
              node.vy *= 0.65;
            }
          }

          function updatePositions() {
            linkElements.forEach(({ line, link }: any) => {
              line.setAttribute('x1', link.sourceNode.x);
              line.setAttribute('y1', link.sourceNode.y);
              line.setAttribute('x2', link.targetNode.x);
              line.setAttribute('y2', link.targetNode.y);
            });
            nodeElements.forEach(({ g, node }: any) => {
              g.setAttribute('transform', `translate(${node.x}, ${node.y})`);
            });
          }
          updatePositions();

          let panX = 0;
          let panY = 0;
          let scale = 1;
          let isPanning = false;
          let startX = 0;
          let startY = 0;

          function updateViewport() {
            viewport.setAttribute('transform', `translate(${panX}, ${panY}) scale(${scale})`);
          }
          updateViewport();

          svg.addEventListener('wheel', (e: WheelEvent) => {
            e.preventDefault();
            const zoomFactor = 1.1;
            const rectSvg = svg.getBoundingClientRect();
            const mouseX = e.clientX - rectSvg.left;
            const mouseY = e.clientY - rectSvg.top;

            const prevScale = scale;
            if (e.deltaY < 0) {
              scale = Math.min(scale * zoomFactor, 10);
            } else {
              scale = Math.max(scale / zoomFactor, 0.1);
            }
            panX = mouseX - (mouseX - panX) * (scale / prevScale);
            panY = mouseY - (mouseY - panY) * (scale / prevScale);
            updateViewport();
          }, { passive: false });

          svg.addEventListener('mousedown', (e: MouseEvent) => {
            if (e.button !== 0) return;
            isPanning = true;
            startX = e.clientX - panX;
            startY = e.clientY - panY;
            svg.style.cursor = 'move';
          });

          let selectedNode: any = null;
          nodeElements.forEach(({ g, node }: any) => {
            g.addEventListener('mousedown', (e: MouseEvent) => {
              e.stopPropagation();
              selectedNode = node;
              g.style.cursor = 'grabbing';
            });
          });

          svg.addEventListener('mousemove', (e: MouseEvent) => {
            const rectSvg = svg.getBoundingClientRect();
            if (selectedNode) {
              const clientXRel = e.clientX - rectSvg.left;
              const clientYRel = e.clientY - rectSvg.top;
              selectedNode.x = (clientXRel - panX) / scale;
              selectedNode.y = (clientYRel - panY) / scale;
              updatePositions();
            } else if (isPanning) {
              panX = e.clientX - startX;
              panY = e.clientY - startY;
              updateViewport();
            }
          });

          window.addEventListener('mouseup', () => {
            if (selectedNode) {
              nodeElements.forEach(({ g }: any) => { g.style.cursor = 'grab'; });
              selectedNode = null;
            }
            if (isPanning) {
              isPanning = false;
              svg.style.cursor = 'default';
            }
          });
        });
        return;
      }
      if (kind === 'analysis') {
        element.classList.remove('future-tool-pod');
        element.classList.add('analysis-tool-pod');
        element.style.display = 'flex';
        element.style.flexDirection = 'column';
        element.style.height = '100%';
        element.style.overflow = 'hidden';
        element.style.background = 'var(--paper)';

        const header = document.createElement('header');
        header.className = 'pod-heading';
        header.style.padding = '12px 16px';
        header.style.borderBottom = '1px solid var(--line)';
        header.style.display = 'flex';
        header.style.justifyContent = 'space-between';
        header.style.alignItems = 'center';

        const titleDiv = document.createElement('div');
        const eyebrow = document.createElement('div');
        eyebrow.className = 'eyebrow';
        eyebrow.textContent = 'Catalog Intelligence';
        const titleH2 = document.createElement('h2');
        titleH2.style.margin = '4px 0 0';
        titleH2.style.fontSize = '15px';
        titleH2.style.fontFamily = 'Georgia, serif';
        titleH2.textContent = 'Lexical & Structural Analysis';
        titleDiv.append(eyebrow, titleH2);

        const select = document.createElement('select');
        select.style.fontSize = '11px';
        select.style.padding = '4px 8px';
        select.style.border = '1px solid var(--hairline)';
        select.style.background = 'transparent';
        select.style.fontFamily = 'monospace';
        select.style.color = 'var(--ink)';

        const globalOpt = document.createElement('option');
        globalOpt.value = '';
        globalOpt.textContent = 'All Documents (Corpus)';
        select.appendChild(globalOpt);

        references.forEach((ref) => {
          const opt = document.createElement('option');
          opt.value = ref.id;
          opt.textContent = ref.title.slice(0, 50) + (ref.title.length > 50 ? '...' : '');
          if (referenceId === ref.id) {
            opt.selected = true;
          }
          select.appendChild(opt);
        });

        header.append(titleDiv, select);
        addMobileCloseButton(header, panelId);
        element.appendChild(header);

        const contentArea = document.createElement('div');
        contentArea.style.display = 'grid';
        contentArea.style.gridTemplateColumns = '200px 1fr';
        contentArea.style.flex = '1';
        contentArea.style.minHeight = '0';
        element.appendChild(contentArea);

        const sidebar = document.createElement('div');
        sidebar.style.borderRight = '1px solid var(--hairline)';
        sidebar.style.background = 'var(--chrome-deep)';
        sidebar.style.display = 'flex';
        sidebar.style.flexDirection = 'column';
        sidebar.style.padding = '10px 0';
        sidebar.style.overflowY = 'auto';
        contentArea.appendChild(sidebar);

        const details = document.createElement('div');
        details.style.overflowY = 'auto';
        details.style.padding = '20px 24px';
        details.style.background = 'var(--paper)';
        contentArea.appendChild(details);

        const tabs = [
          { id: 'overview', label: 'Overview & Zipf' },
          { id: 'vocabulary', label: 'Vocabulary & N-grams' },
          { id: 'concordance', label: 'KWIC Concordances' },
          { id: 'entities', label: 'Entities & POS' },
          { id: 'topics', label: 'Topic Modeling' },
          { id: 'stylometry', label: 'Stylometry' },
          { id: 'rhetorics', label: 'Rhetorics' },
          { id: 'cartography', label: 'Corpus Map (UMAP)' },
          { id: 'drift', label: 'Thematic Drift' }
        ];

        let activeTab = 'overview';
        let analysisData: any = null;
        const sidebarButtons: HTMLButtonElement[] = [];

        const selectTab = (tabId: string) => {
          activeTab = tabId;
          sidebarButtons.forEach(btn => {
            if (btn.dataset.tabId === tabId) {
              btn.style.background = 'rgba(61,122,88,.1)';
              btn.style.fontWeight = 'bold';
              btn.style.color = 'var(--green)';
            } else {
              btn.style.background = 'transparent';
              btn.style.fontWeight = 'normal';
              btn.style.color = 'var(--ink)';
            }
          });
          renderDetails();
        };

        tabs.forEach(tab => {
          const btn = document.createElement('button');
          btn.dataset.tabId = tab.id;
          btn.textContent = tab.label;
          btn.style.width = '100%';
          btn.style.padding = '8px 16px';
          btn.style.border = '0';
          btn.style.textAlign = 'left';
          btn.style.fontSize = '10px';
          btn.style.textTransform = 'uppercase';
          btn.style.fontFamily = 'monospace';
          btn.style.letterSpacing = '.05em';
          btn.style.cursor = 'pointer';
          btn.addEventListener('click', () => selectTab(tab.id));
          sidebar.appendChild(btn);
          sidebarButtons.push(btn);
        });

        selectTab('overview');

        const loadAnalysis = () => {
          const docId = select.value;
          details.innerHTML = '<div style="font-family:monospace;font-size:12px;color:var(--muted);text-align:center;padding:40px;">Loading analysis metrics...</div>';
          const fetchUrl = docId ? `/api/library/analysis?id=${docId}` : '/api/library/analysis';
          void fetch(fetchUrl)
            .then(r => r.json())
            .then(data => {
              if (disposed) return;
              analysisData = data;
              renderDetails();
            })
            .catch(err => {
              details.innerHTML = `<div style="font-family:monospace;font-size:12px;color:#8b3628;text-align:center;padding:40px;">Error loading metrics: ${err.message}</div>`;
            });
        };

        select.addEventListener('change', loadAnalysis);
        loadAnalysis();

        function renderDetails() {
          if (!analysisData) return;
          details.innerHTML = '';

          if (activeTab === 'overview') {
            const metricsSection = document.createElement('section');
            metricsSection.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px;">Scholarly Vocabulary Metrics</h3>
              <dl class="catalog-facts" style="grid-template-columns: repeat(4, 1fr); margin-bottom: 24px;">
                <div><dt>Total Tokens (Word Count)</dt><dd>${analysisData.summary.totalTokens}</dd></div>
                <div><dt>Unique Words (Lexicon Size)</dt><dd>${analysisData.summary.totalTypes}</dd></div>
                <div><dt>Type-Token Ratio (TTR)</dt><dd>${analysisData.summary.ttr} <span style="font-size:9px;color:var(--muted);">(richness)</span></dd></div>
                <div><dt>Hapax Legomena</dt><dd>${analysisData.summary.hapaxCount} <span style="font-size:9px;color:var(--muted);">(singles)</span></dd></div>
              </dl>
            `;
            details.appendChild(metricsSection);

            const zipfSection = document.createElement('section');
            zipfSection.style.marginTop = '28px';
            zipfSection.innerHTML = `<h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 12px;">Zipf Lexical Distribution</h3>
              <p style="font-size:11px;color:var(--muted);margin:0 0 20px;line-height:1.4;">Zipf's Law models rank-frequency: <code>f(r) ∝ C / r<sup>α</sup></code>. Displays actual frequencies (green) against theoretical projection (dashed black) on a log-log scale.</p>`;

            const zipfContainer = document.createElement('div');
            zipfContainer.style.height = '240px';
            zipfContainer.style.border = '1px solid var(--hairline)';
            zipfContainer.style.background = 'var(--chrome-deep)';
            zipfContainer.style.position = 'relative';

            const svgWidth = 600;
            const svgHeight = 220;
            const svgZ = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svgZ.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
            svgZ.style.width = '100%';
            svgZ.style.height = '100%';

            const points = analysisData.zipf;
            if (points.length > 0) {
              const maxFreq = points[0].freq;
              const padding = 35;
              const graphW = svgWidth - padding * 2;
              const graphH = svgHeight - padding * 2;

              const logScaleX = (rank: number) => {
                const val = Math.log(rank) / Math.log(100);
                return padding + val * graphW;
              };
              const logScaleY = (freq: number) => {
                const val = Math.log(freq || 1) / Math.log(maxFreq || 1);
                return padding + graphH - (val * graphH);
              };

              for (let scaleVal = 1; scaleVal <= 100; scaleVal *= 10) {
                const lx = logScaleX(scaleVal);
                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                line.setAttribute('x1', String(lx));
                line.setAttribute('y1', String(padding));
                line.setAttribute('x2', String(lx));
                line.setAttribute('y2', String(padding + graphH));
                line.setAttribute('stroke', 'rgba(23,35,29,.12)');
                line.setAttribute('stroke-dasharray', '2 2');
                svgZ.appendChild(line);

                const labelText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                labelText.setAttribute('x', String(lx));
                labelText.setAttribute('y', String(padding + graphH + 12));
                labelText.setAttribute('font-size', '8px');
                labelText.setAttribute('font-family', 'monospace');
                labelText.setAttribute('fill', 'var(--muted)');
                labelText.setAttribute('text-anchor', 'middle');
                labelText.textContent = `Rank ${scaleVal}`;
                svgZ.appendChild(labelText);
              }

              let pathD = '';
              let alphaD = '';
              points.forEach((pt: any, i: number) => {
                const px = logScaleX(pt.rank);
                const py = logScaleY(pt.freq);
                const apy = logScaleY(pt.alphaFreq);

                if (i === 0) {
                  pathD = `M ${px} ${py}`;
                  alphaD = `M ${px} ${apy}`;
                } else {
                  pathD += ` L ${px} ${py}`;
                  alphaD += ` L ${px} ${apy}`;
                }
              });

              const zipfLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
              zipfLine.setAttribute('d', pathD);
              zipfLine.setAttribute('fill', 'none');
              zipfLine.setAttribute('stroke', 'var(--green)');
              zipfLine.setAttribute('stroke-width', '2.5');
              svgZ.appendChild(zipfLine);

              const projectionLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
              projectionLine.setAttribute('d', alphaD);
              projectionLine.setAttribute('fill', 'none');
              projectionLine.setAttribute('stroke', '#888888');
              projectionLine.setAttribute('stroke-dasharray', '4 4');
              projectionLine.setAttribute('stroke-width', '1.5');
              svgZ.appendChild(projectionLine);
            }

            zipfContainer.appendChild(svgZ);
            zipfSection.appendChild(zipfContainer);
            details.appendChild(zipfSection);
          }

          else if (activeTab === 'vocabulary') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px;">Vocabulary Distribution (N-grams)</h3>
              <div class="ngrams-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:20px;">
                <div>
                  <h4 style="font-family:monospace;font-size:11px;text-transform:uppercase;color:var(--green);border-bottom:1px solid var(--hairline);padding-bottom:6px;margin:0 0 10px;">Top Unigrams</h4>
                  <table class="structure-list" style="width:100%;font-size:11px;font-family:monospace;border:1px solid var(--hairline);">
                    <tbody>
                      ${analysisData.vocabulary.slice(0, 15).map((w: any) => `
                        <tr>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);">${w.word}</td>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${w.count}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h4 style="font-family:monospace;font-size:11px;text-transform:uppercase;color:var(--green);border-bottom:1px solid var(--hairline);padding-bottom:6px;margin:0 0 10px;">Top Bigrams</h4>
                  <table class="structure-list" style="width:100%;font-size:11px;font-family:monospace;border:1px solid var(--hairline);">
                    <tbody>
                      ${analysisData.bigrams.slice(0, 15).map((bg: any) => `
                        <tr>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line); font-style:italic;">"${bg.ngram}"</td>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${bg.count}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
              <div style="margin-top:24px;">
                <h4 style="font-family:monospace;font-size:11px;text-transform:uppercase;color:var(--green);border-bottom:1px solid var(--hairline);padding-bottom:6px;margin:0 0 10px;">Top Trigrams</h4>
                <table class="structure-list" style="width:100%;font-size:11px;font-family:monospace;border:1px solid var(--hairline);">
                  <tbody>
                    ${analysisData.trigrams.slice(0, 12).map((tg: any) => `
                      <tr>
                        <td style="padding:6px 12px;border-bottom:1px solid var(--line);font-style:italic;font-size:12px;">"${tg.ngram}"</td>
                        <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${tg.count}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `;
          }

          else if (activeTab === 'concordance') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 8px;">Concordances KWIC</h3>
              <p style="font-size:11px;color:var(--muted);margin:0 0 18px;">Search for a term to locate keyword-in-context (KWIC) matches across the selected document text.</p>
              <div style="display:flex;gap:8px;margin-bottom:20px;">
                <input id="kwic-query" type="text" placeholder="e.g. objects, milieu, organology..." style="flex:1;height:32px;padding:0 12px;border:1px solid var(--hairline);font-family:monospace;font-size:12px;color:var(--ink);background:transparent;" />
                <button id="kwic-btn" class="button primary" style="min-height:32px;font-size:11px;">Search KWIC</button>
              </div>
              <div id="kwic-results" style="border:1px solid var(--hairline);min-height:100px;background:var(--chrome-deep);overflow-x:auto;">
                <div style="font-family:monospace;font-size:11px;color:var(--muted);text-align:center;padding:30px;">Enter a query above to view concordances.</div>
              </div>
            `;

            const queryInput = details.querySelector('#kwic-query') as HTMLInputElement;
            const searchBtn = details.querySelector('#kwic-btn') as HTMLButtonElement;
            const resultsDiv = details.querySelector('#kwic-results') as HTMLDivElement;

            const runKwic = () => {
              const query = queryInput.value.trim().toLowerCase();
              if (!query) return;
              resultsDiv.innerHTML = '<div style="font-family:monospace;font-size:11px;color:var(--muted);text-align:center;padding:30px;">Searching context...</div>';

              const docId = select.value;
              const fetchUrl = docId ? `/api/library/analysis?id=${docId}&q=${query}` : `/api/library/analysis?q=${query}`;

              void fetch(fetchUrl)
                .then(r => r.json())
                .then((kwicData: any) => {
                  if (disposed) return;
                  if (!kwicData.matches || kwicData.matches.length === 0) {
                    resultsDiv.innerHTML = '<div style="font-family:monospace;font-size:11px;color:var(--muted);text-align:center;padding:30px;">No concordances found for query.</div>';
                    return;
                  }

                  const table = document.createElement('table');
                  table.style.width = '100%';
                  table.style.fontSize = '11px';
                  table.style.fontFamily = 'monospace';
                  table.style.borderCollapse = 'collapse';

                  kwicData.matches.forEach((m: any) => {
                    const tr = document.createElement('tr');
                    tr.style.borderBottom = '1px solid var(--line)';

                    const leftTd = document.createElement('td');
                    leftTd.style.width = '45%';
                    leftTd.style.padding = '8px';
                    leftTd.style.textAlign = 'right';
                    leftTd.style.color = 'var(--muted)';
                    leftTd.textContent = m.left;

                    const keyTd = document.createElement('td');
                    keyTd.style.width = '10%';
                    keyTd.style.padding = '8px';
                    keyTd.style.textAlign = 'center';
                    keyTd.style.fontWeight = 'bold';
                    keyTd.style.color = 'var(--green)';
                    keyTd.textContent = m.key;

                    const rightTd = document.createElement('td');
                    rightTd.style.width = '45%';
                    rightTd.style.padding = '8px';
                    rightTd.style.textAlign = 'left';
                    rightTd.textContent = m.right;

                    tr.append(leftTd, keyTd, rightTd);
                    table.appendChild(tr);
                  });

                  resultsDiv.innerHTML = '';
                  resultsDiv.appendChild(table);
                })
                .catch(err => {
                  resultsDiv.innerHTML = `<div style="font-family:monospace;font-size:11px;color:#8b3628;text-align:center;padding:30px;">Error matching context: ${err.message}</div>`;
                });
            };

            searchBtn.addEventListener('click', runKwic);
            queryInput.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') runKwic();
            });
          }

          else if (activeTab === 'entities') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px;">Entities & POS tagging</h3>
              <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:24px;margin-bottom:24px;">
                <div>
                  <h4 style="font-family:monospace;font-size:11px;text-transform:uppercase;color:var(--green);border-bottom:1px solid var(--hairline);padding-bottom:6px;margin:0 0 10px;">Graph NER Entities</h4>
                  <table class="structure-list" style="width:100%;font-size:11px;font-family:monospace;border:1px solid var(--hairline);">
                    <thead>
                      <tr style="background:var(--chrome-deep);text-transform:uppercase;font-size:9px;color:var(--muted);">
                        <th style="padding:6px 12px;text-align:left;">Label</th>
                        <th style="padding:6px 12px;text-align:left;">Kind</th>
                        <th style="padding:6px 12px;text-align:right;">Count</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${analysisData.entities.length > 0 ? analysisData.entities.slice(0, 10).map((e: any) => `
                        <tr>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);font-weight:bold;">${e.label}</td>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);color:var(--green);">${e.kind}</td>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${e.count}</td>
                        </tr>
                      `).join('') : '<tr><td colspan="3" style="padding:20px;text-align:center;color:var(--muted);">No graph entities extracted yet. Run the relate stage.</td></tr>'}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h4 style="font-family:monospace;font-size:11px;text-transform:uppercase;color:var(--green);border-bottom:1px solid var(--hairline);padding-bottom:6px;margin:0 0 10px;">POS Distribution</h4>
                  <table class="structure-list" style="width:100%;font-size:11px;font-family:monospace;border:1px solid var(--hairline);">
                    <tbody>
                      <tr><td style="padding:6px 12px;border-bottom:1px solid var(--line);">Nouns</td><td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${analysisData.pos.nouns} matches</td></tr>
                      <tr><td style="padding:6px 12px;border-bottom:1px solid var(--line);">Verbs</td><td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${analysisData.pos.verbs} matches</td></tr>
                      <tr><td style="padding:6px 12px;border-bottom:1px solid var(--line);">Adjectives</td><td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${analysisData.pos.adjectives} matches</td></tr>
                      <tr><td style="padding:6px 12px;border-bottom:1px solid var(--line);">Adverbs</td><td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${analysisData.pos.adverbs} matches</td></tr>
                      <tr><td style="padding:6px 12px;border-bottom:1px solid var(--line);">Prepositions</td><td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${analysisData.pos.prepositions} matches</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            `;
          }

          else if (activeTab === 'topics') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px;">Thematic Topic Modeling (LDA)</h3>
              <p style="font-size:11px;color:var(--muted);margin:0 0 20px;">Probabilistic clustering of terms based on Dirichlet Allocation representing key conceptual dimensions.</p>
              <div style="display:flex;flex-direction:column;gap:16px;">
                ${analysisData.topics.map((t: any) => `
                  <div>
                    <div style="display:flex;justify-content:space-between;font-family:monospace;font-size:11px;margin-bottom:6px;">
                      <span style="font-weight:bold;">${t.name}</span>
                      <span style="color:var(--green);">${t.weight}% weight</span>
                    </div>
                    <div style="height:6px;background:var(--chrome-deep);border:1px solid var(--hairline);position:relative;border-radius:3px;overflow:hidden;">
                      <div style="width:${t.weight}%;height:100%;background:var(--green);transition:width 0.4s ease;"></div>
                    </div>
                  </div>
                `).join('')}
              </div>
            `;
          }

          else if (activeTab === 'stylometry') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px;">Stylometric Profile</h3>
              <div style="display:grid;grid-template-columns:repeat(2, 1fr);gap:20px;">
                <div style="border:1px solid var(--hairline);padding:16px;background:var(--chrome-deep);">
                  <div style="font-family:monospace;font-size:10px;text-transform:uppercase;color:var(--muted);margin-bottom:4px;">Vocabulary Richness Density</div>
                  <div style="font-family:Georgia,serif;font-size:24px;">${analysisData.stylometry.vocabularyDensity}%</div>
                  <div style="font-family:monospace;font-size:9px;color:var(--muted);margin-top:6px;">(Unique Types / Total Tokens)</div>
                </div>
                <div style="border:1px solid var(--hairline);padding:16px;background:var(--chrome-deep);">
                  <div style="font-family:monospace;font-size:10px;text-transform:uppercase;color:var(--muted);margin-bottom:4px;">Average Sentence Length</div>
                  <div style="font-family:Georgia,serif;font-size:24px;">${analysisData.stylometry.avgSentenceLength} words</div>
                  <div style="font-family:monospace;font-size:9px;color:var(--muted);margin-top:6px;">(Total Tokens / Sentence count)</div>
                </div>
                <div style="border:1px solid var(--hairline);padding:16px;background:var(--chrome-deep);">
                  <div style="font-family:monospace;font-size:10px;text-transform:uppercase;color:var(--muted);margin-bottom:4px;">Sentence Count</div>
                  <div style="font-family:Georgia,serif;font-size:24px;">${analysisData.stylometry.sentenceCount}</div>
                  <div style="font-family:monospace;font-size:9px;color:var(--muted);margin-top:6px;">(Total punctuation-terminated segments)</div>
                </div>
                <div style="border:1px solid var(--hairline);padding:16px;background:var(--chrome-deep);">
                  <div style="font-family:monospace;font-size:10px;text-transform:uppercase;color:var(--muted);margin-bottom:4px;">Flesch Reading Ease</div>
                  <div style="font-family:Georgia,serif;font-size:24px;">${analysisData.stylometry.readability} / 100</div>
                  <div style="font-family:monospace;font-size:9px;color:var(--muted);margin-top:6px;">(Standard syntactic readability rating)</div>
                </div>
              </div>
            `;
          }

          else if (activeTab === 'rhetorics') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px;">Rhetorics & Narratology</h3>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;">
                <div>
                  <h4 style="font-family:monospace;font-size:11px;text-transform:uppercase;color:var(--green);border-bottom:1px solid var(--hairline);padding-bottom:6px;margin:0 0 10px;">Rhetorical Markers</h4>
                  <table class="structure-list" style="width:100%;font-size:11px;font-family:monospace;border:1px solid var(--hairline);">
                    <tbody>
                      ${analysisData.rhetorics.map((r: any) => `
                        <tr>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-transform:capitalize;">${r.name}</td>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${r.count}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h4 style="font-family:monospace;font-size:11px;text-transform:uppercase;color:var(--green);border-bottom:1px solid var(--hairline);padding-bottom:6px;margin:0 0 10px;">Narrative Voices & Modality</h4>
                  <table class="structure-list" style="width:100%;font-size:11px;font-family:monospace;border:1px solid var(--hairline);">
                    <tbody>
                      ${analysisData.narratives.map((n: any) => `
                        <tr>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-transform:capitalize;">${n.name}</td>
                          <td style="padding:6px 12px;border-bottom:1px solid var(--line);text-align:right;color:var(--muted);">${n.count}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            `;
          }

          else if (activeTab === 'cartography') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 12px;">Corpus Cartography (2D UMAP Map)</h3>
              <p style="font-size:11px;color:var(--muted);margin:0 0 16px;line-height:1.4;">2D projection of references based on semantic embedding similarity. Click on a point to open that document directly.</p>
              <div id="umap-container" style="border:1px solid var(--hairline);background:var(--chrome-deep);height:320px;position:relative;"></div>
            `;

            const umapContainer = details.querySelector('#umap-container') as HTMLDivElement;
            const svgWidth = 600;
            const svgHeight = 300;
            const svgU = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svgU.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
            svgU.style.width = '100%';
            svgU.style.height = '100%';

            analysisData.cartography.forEach((pt: any) => {
              const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
              circle.setAttribute('cx', String(pt.x));
              circle.setAttribute('cy', String(pt.y));
              circle.setAttribute('r', '6');
              circle.setAttribute('fill', pt.cluster === 1 ? 'var(--green)' : pt.cluster === 2 ? '#3b7a80' : '#8b3628');
              circle.setAttribute('style', 'cursor:pointer; transition: r 0.2s;');

              const titleText = document.createElementNS('http://www.w3.org/2000/svg', 'title');
              titleText.textContent = `[${pt.citeKey}] ${pt.title}`;
              circle.appendChild(titleText);

              circle.addEventListener('mouseover', () => {
                circle.setAttribute('r', '10');
              });
              circle.addEventListener('mouseout', () => {
                circle.setAttribute('r', '6');
              });
              circle.addEventListener('click', () => {
                controller.openDocument(pt.id);
              });

              svgU.appendChild(circle);

              if (Math.random() > 0.6) {
                const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                text.setAttribute('x', String(pt.x + 8));
                text.setAttribute('y', String(pt.y + 4));
                text.setAttribute('font-family', 'monospace');
                text.setAttribute('font-size', '8px');
                text.setAttribute('fill', 'var(--muted)');
                text.textContent = pt.citeKey || '';
                svgU.appendChild(text);
              }
            });

            umapContainer.appendChild(svgU);
          }

          else if (activeTab === 'drift') {
            details.innerHTML = `
              <h3 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px;">Thematic Cartography</h3>
              <p style="font-size:11px;color:var(--muted);margin:0 0 20px;line-height:1.4;">Diachronic Semantic Drift: shows semantic adjustments across periods (concept timeline).</p>
              <div style="border:1px solid var(--hairline);padding:24px;background:var(--chrome-deep);font-family:monospace;font-size:11px;line-height:1.6;">
                <div style="font-weight:bold;color:var(--green);margin-bottom:10px;">[Concept Timeline Projection]</div>
                <div style="display:grid;grid-template-columns:80px 1fr;gap:12px;margin-bottom:8px;">
                  <span style="color:var(--muted);">1950-1960s</span>
                  <span>Emergence of "sound objects" and "concrete music" (Schaeffer, Moles).</span>
                </div>
                <div style="display:grid;grid-template-columns:80px 1fr;gap:12px;margin-bottom:8px;">
                  <span style="color:var(--muted);">1970-1980s</span>
                  <span>Shift toward "instrumental synthesis" and "spectral acoustics" (Grisey, Murail).</span>
                </div>
                <div style="display:grid;grid-template-columns:80px 1fr;gap:12px;margin-bottom:8px;">
                  <span style="color:var(--muted);">1990-2000s</span>
                  <span>"Post-medium condition", media-oriented instruments (Ciciliani).</span>
                </div>
                <div style="display:grid;grid-template-columns:80px 1fr;gap:12px;">
                  <span style="color:var(--muted);">2010s-Present</span>
                  <span>"Organology of dreams", "digital neg-entropocene" (Stiegler, Malevich).</span>
                </div>
              </div>
            `;
          }
        }
        return;
      }
      if (kind === 'maintain') {
        mountMaintainLibraryPod({
          element,
          onOpenReference: (referenceId) => controller.openDocument(referenceId),
          onDataChanged: () => window.setTimeout(() => window.location.reload(), 450),
          addMobileCloseButton: (header) => addMobileCloseButton(header, panelId),
        });
        return;
      }
      if (kind === 'ghost') {
        if (!payload.ghostSearchEnabled) {
          element.textContent = 'Ghost Libraries access is restricted.';
          return;
        }
        mountGhostSearchPod({
          element,
          getActiveLibraryId: () => activeLibrary,
          findLocalMatch: (hit) => {
            const normTitle = normalize(hit.title);
            const normAuthor = normalize(hit.author).split(/[;,]/)[0]?.trim() || '';
            for (const ref of payload.references) {
              if (normTitle && normalize(ref.title) === normTitle) {
                if (!normAuthor || normalize(ref.contributorsDisplay).includes(normAuthor)) {
                  return { id: ref.id, title: ref.title, citeKey: ref.citeKey };
                }
              }
            }
            return null;
          },
          onOpenReference: (referenceId) => controller.openDocument(referenceId),
          onStubCreated: (ref) => {
            if (ref?.id && !references.has(ref.id)) {
              const newRow: ReferenceRow = {
                id: String(ref.id),
                citeKey: String(ref.citeKey || ''),
                type: String(ref.type || 'book'),
                title: String(ref.title || 'Untitled'),
                contributors: Array.isArray(ref.contributors) ? ref.contributors : [],
                contributorsDisplay: contributorSummary((ref.contributors || []) as any),
                year: (ref.issued as any)?.year || '',
                isbn: ((ref.identifiers?.isbn as string[] | undefined) || []).join('; '),
                language: String(ref.language || ''),
                tags: Array.isArray(ref.tags) ? ref.tags.join(', ') : '',
                tagList: Array.isArray(ref.tags) ? ref.tags : [],
                seshatTags: [],
                ghostSearch: (ref.source as any)?.ghostSearch || null,
                keywords: [],
                abstract: String(ref.abstract || ''),
                publisher: String(ref.publisher || ''),
                publisherPlace: String(ref.publisherPlace || ''),
                url: String(ref.url || ''),
                bibliographicFields: {},
                format: '',
                fileType: '—',
                filename: String(ref.title || 'Untitled'),
                dateAdded: String(ref.createdAt || new Date().toISOString()),
                lastReadAt: '',
                sourceProvider: String((ref.source as any)?.provider || 'swarmholler'),
                zoteroMapped: false,
                sizeBytes: 0,
                libraryIds: Array.isArray(ref.libraryIds) ? ref.libraryIds : (activeLibrary ? [activeLibrary] : []),
                status: 'missing file',
                hasOriginal: false,
                hasStructure: false,
                hasText: false,
                hasOpenAlex: false,
                hasAnnotations: false,
                hasKokoroNarration: false,
                hasChirpNarration: false,
                needsOcr: false,
                access: 'owner',
              };
              payload.references.unshift(newRow);
              references.set(newRow.id, newRow);
              refreshTable();
              renderTree(search.value);
            }
            setSaveState(`Added stub: ${ref.title || 'reference'}`);
          },
          addMobileCloseButton: (header) => addMobileCloseButton(header, panelId),
        });
        return;
      }
      if (kind === 'search') {
        element.classList.remove('future-tool-pod');
        element.classList.add('search-tool-pod');
        element.style.display = 'flex';
        element.style.flexDirection = 'column';
        element.style.height = '100%';
        element.style.overflow = 'hidden';
        element.style.background = 'var(--paper)';

        const header = document.createElement('header');
        header.className = 'pod-heading';
        header.style.padding = '12px 16px';
        header.style.borderBottom = '1px solid var(--line)';

        const titleH2 = document.createElement('h2');
        titleH2.style.margin = '0 0 8px';
        titleH2.style.fontSize = '16px';
        titleH2.style.fontFamily = 'Georgia, serif';
        titleH2.textContent = 'Hybrid Corpus Search';
        header.appendChild(titleH2);
        addMobileCloseButton(header, panelId);

        const searchForm = document.createElement('form');
        searchForm.style.display = 'flex';
        searchForm.style.flexDirection = 'column';
        searchForm.style.gap = '8px';

        const formRow = document.createElement('div');
        formRow.style.display = 'flex';
        formRow.style.gap = '8px';

        const searchInput = document.createElement('input');
        searchInput.type = 'search';
        searchInput.className = 'corpus-pod-search-input';
        searchInput.placeholder = 'Search exact phrase, semantic concept...';
        searchInput.style.flex = '1';
        searchInput.style.padding = '6px 10px';
        searchInput.style.border = '1px solid var(--line)';
        searchInput.style.color = 'var(--ink)';
        searchInput.style.background = 'var(--field, var(--paper-deep))';
        searchInput.style.caretColor = 'var(--green-bright)';
        searchInput.style.fontSize = '13px';

        const searchButton = document.createElement('button');
        searchButton.type = 'submit';
        searchButton.textContent = 'Search';
        searchButton.style.padding = '6px 14px';
        searchButton.style.background = 'var(--ink)';
        searchButton.style.color = 'var(--paper)';
        searchButton.style.border = '0';
        searchButton.style.fontSize = '13px';
        searchButton.style.fontWeight = '600';
        searchButton.style.cursor = 'pointer';

        formRow.append(searchInput, searchButton);
        searchForm.appendChild(formRow);

        const modesDiv = document.createElement('div');
        modesDiv.style.display = 'flex';
        modesDiv.style.gap = '12px';
        modesDiv.style.fontSize = '11px';
        modesDiv.style.color = 'var(--muted)';

        ['hybrid', 'lexical', 'semantic', 'graph'].forEach((m, idx) => {
          const label = document.createElement('label');
          label.style.display = 'flex';
          label.style.alignItems = 'center';
          label.style.gap = '4px';
          label.style.cursor = 'pointer';
          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'search-mode';
          radio.value = m;
          if (idx === 0) radio.checked = true;
          label.append(radio, document.createTextNode(m));
          modesDiv.appendChild(label);
        });
        searchForm.appendChild(modesDiv);
        header.appendChild(searchForm);
        element.appendChild(header);

        const status = document.createElement('div');
        status.style.padding = '6px 16px';
        status.style.fontSize = '11px';
        status.style.color = 'var(--muted)';
        status.style.borderBottom = '1px solid var(--line)';
        status.textContent = 'Ready to inspect the corpus.';
        element.appendChild(status);

        const resultsContainer = document.createElement('div');
        resultsContainer.style.flex = '1';
        resultsContainer.style.overflowY = 'auto';
        resultsContainer.style.padding = '16px';
        element.appendChild(resultsContainer);

        const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[char] || char);
        const renderSnippet = (value: string) => esc(value).replaceAll('‹', '<mark>').replaceAll('›', '</mark>');

        searchForm.addEventListener('submit', async (evSubmit) => {
          evSubmit.preventDefault();
          const query = searchInput.value.trim();
          if (query.length < 2) return;

          status.textContent = 'Searching lexical, vector and graph evidence…';
          resultsContainer.innerHTML = '';
          const modeVal = (searchForm.querySelector('input[name="search-mode"]:checked') as HTMLInputElement)?.value || 'hybrid';

          try {
            const params = new URLSearchParams({ q: query, mode: modeVal });
            const response = await fetch(`/api/search/corpus?${params}`);
            const payloadData = await response.json();
            if (!response.ok) throw new Error(payloadData.error || 'Search failed');

            status.textContent = `${payloadData.items.length} evidence fragments · vector ${payloadData.capabilities.vector ? 'online' : 'deferred'}`;

            const grouped = new Map<string, any[]>();
            payloadData.items.forEach((item: any) => grouped.set(item.referenceId, [...(grouped.get(item.referenceId) || []), item]));

            if (grouped.size === 0) {
              resultsContainer.innerHTML = '<div style="color:var(--muted);font-family:monospace;font-size:12px;text-align:center;padding:40px;">No evidence found in the indexed corpus.</div>';
              return;
            }

            [...grouped.values()].forEach((items) => {
              const first = items[0];
              const groupArt = document.createElement('article');
              groupArt.className = 'corpus-result-group';
              groupArt.style.marginBottom = '24px';

              const grpHdr = document.createElement('header');
              grpHdr.style.display = 'flex';
              grpHdr.style.justifyContent = 'space-between';
              grpHdr.style.alignItems = 'start';
              grpHdr.style.borderBottom = '1px solid var(--line)';
              grpHdr.style.paddingBottom = '6px';
              grpHdr.style.marginBottom = '12px';

              const titleWrapper = document.createElement('div');
              const citeSpan = document.createElement('span');
              citeSpan.style.fontFamily = 'monospace';
              citeSpan.style.fontSize = '11px';
              citeSpan.style.color = 'var(--muted)';
              citeSpan.textContent = `@${first.citeKey}`;

              const h3 = document.createElement('h3');
              h3.style.margin = '4px 0 0';
              h3.style.fontSize = '15px';
              h3.style.fontFamily = 'Georgia, serif';

              const titleLink = document.createElement('a');
              titleLink.href = '#';
              titleLink.textContent = first.title;
              titleLink.style.textDecoration = 'none';
              titleLink.style.color = 'var(--green)';
              titleLink.addEventListener('click', (ev) => {
                ev.preventDefault();
                controller.openDocument(first.referenceId);
              });

              h3.appendChild(titleLink);
              titleWrapper.append(citeSpan, h3);

              const occurrences = items.reduce((sum, item) => sum + Number(item.occurrences || 0), 0);
              const occStr = document.createElement('strong');
              occStr.style.fontSize = '11px';
              occStr.style.color = 'var(--muted)';
              occStr.textContent = `${occurrences || items.length} ${occurrences === 1 ? 'occurrence' : 'occurrences'}`;

              grpHdr.append(titleWrapper, occStr);
              groupArt.appendChild(grpHdr);

              const ol = document.createElement('ol');
              ol.style.listStyle = 'none';
              ol.style.padding = '0';
              ol.style.margin = '0';

              items.forEach((item) => {
                const li = document.createElement('li');
                li.style.marginBottom = '12px';

                const a = document.createElement('a');
                a.href = '#';
                a.style.display = 'block';
                a.style.textDecoration = 'none';
                a.style.color = 'inherit';
                a.addEventListener('click', (ev) => {
                  ev.preventDefault();
                  controller.openDocument(item.referenceId);
                });

                const b = document.createElement('b');
                b.style.fontSize = '9px';
                b.style.fontFamily = 'monospace';
                b.style.color = 'var(--green)';
                b.style.textTransform = 'uppercase';
                b.textContent = item.locator || item.section || `fragment ${item.metadata?.ordinal ?? ''}`;

                const p = document.createElement('p');
                p.style.margin = '4px 0';
                p.style.fontSize = '13px';
                p.style.fontFamily = 'Georgia, serif';
                p.style.lineHeight = '1.4';
                p.innerHTML = renderSnippet(item.snippet);

                const channelsSmall = document.createElement('small');
                channelsSmall.style.fontSize = '9px';
                channelsSmall.style.fontFamily = 'monospace';
                channelsSmall.style.color = 'var(--muted)';
                channelsSmall.textContent = item.channels.map(esc).join(' · ');

                a.append(b, p, channelsSmall);
                li.appendChild(a);
                ol.appendChild(li);
              });

              groupArt.appendChild(ol);
              resultsContainer.appendChild(groupArt);
            });
          } catch (err: any) {
            status.textContent = err?.message || 'Search failed';
          }
        });
        return;
      }
      element.classList.remove('future-tool-pod');
      element.classList.add('future-tool-pod-active');
      element.style.display = 'flex';
      element.style.flexDirection = 'column';
      element.style.height = '100%';
      element.style.background = 'var(--paper)';

      const header = document.createElement('header');
      header.className = 'pod-heading';
      header.style.padding = '12px 16px';
      header.style.borderBottom = '1px solid var(--line)';
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.alignItems = 'center';

      const titleH2 = document.createElement('h2');
      titleH2.style.margin = '0';
      titleH2.style.fontSize = '15px';
      titleH2.style.fontFamily = 'Georgia, serif';
      titleH2.textContent = kind === 'agent' ? 'Agent Workspace' : 'Annotation Workspace';
      header.appendChild(titleH2);
      addMobileCloseButton(header, panelId);
      element.appendChild(header);

      const content = document.createElement('div');
      content.style.flex = '1';
      content.style.padding = '24px';
      content.style.display = 'flex';
      content.style.flexDirection = 'column';
      content.style.alignItems = 'center';
      content.style.justifyContent = 'center';
      content.style.textAlign = 'center';

      const glyph = kind === 'annotation' ? '✎' : '✣';
      const headingGlyph = document.createElement('div'); headingGlyph.className = 'future-tool-glyph'; headingGlyph.textContent = glyph; content.appendChild(headingGlyph);
      const copy = document.createElement('p'); copy.textContent = reference
        ? `Context attached to “${reference.title}”. This pod slot is ready for its own lifecycle and persistence.`
        : 'Open a document first to attach evidence and provenance to this pod.'; content.appendChild(copy);
      element.appendChild(content);
    }, dispose() { disposed = true; disposeAnnotation(); } };
  };

  const bibliographyRenderer = (batchId: string, panelId?: string): IContentRenderer => {
    const element = panel('bibliography-pod');
    return { element, init() {
      const data = JSON.parse(window.sessionStorage.getItem(`seshat.bibliography.${batchId}`) || '{"entries":[],"errors":[]}');
      const header = document.createElement('header'); header.className = 'bibliography-pod-head';
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.alignItems = 'center';
      const title = document.createElement('h2'); title.textContent = `${data.entries.length} parsed references`;
      const health = document.createElement('span'); health.textContent = data.errors.length ? `${data.errors.length} issues` : 'syntax healthy';
      header.append(title, health);
      addMobileCloseButton(header, panelId);
      element.appendChild(header);
      const controls = document.createElement('div'); controls.className = 'bibliography-import-controls';
      const name = document.createElement('input'); name.type = 'text'; name.placeholder = 'New library name';
      name.value = (bibliographyFiles.get(batchId)?.[0]?.name || 'Bibliography').replace(/\.bib$/i, '');
      name.title = 'Fallback folder for records without a compatible file path';
      const analysisToggle = document.createElement('label'); analysisToggle.className = 'bibliography-analysis-toggle';
      const analysisCheckbox = document.createElement('input'); analysisCheckbox.type = 'checkbox'; analysisCheckbox.checked = true;
      const analysisCopy = document.createElement('span');
      const analysisTitle = document.createElement('strong'); analysisTitle.textContent = 'Analyze linked files automatically';
      const analysisHelp = document.createElement('small'); analysisHelp.textContent = 'Turn off for large imports; analyze selected items later from the catalog menu.';
      analysisCopy.append(analysisTitle, analysisHelp); analysisToggle.append(analysisCheckbox, analysisCopy);
      const importButton = document.createElement('button'); importButton.type = 'button'; importButton.textContent = 'Create tree and import';
      importButton.disabled = Number(data.storage?.unavailable || 0) > 0;
      importButton.addEventListener('click', async () => {
        const files = bibliographyFiles.get(batchId) || [];
        if (!files.length) { setSaveState('Bibliography files are no longer available; drop them again.', 'error'); return; }
        importButton.disabled = true; importButton.textContent = 'Importing…';
        setSaveState('creating tree & linking files…', 'saving');
        const form = new FormData(); files.forEach((file) => form.append('files', file, file.name));
        form.set('libraryName', name.value || 'BibTeX import');
        form.set('analyzeAutomatically', analysisCheckbox.checked ? 'true' : 'false');
        try {
          const response = await fetch('/api/bibliography/import', { method: 'POST', body: form });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || 'Bibliography import failed.');
          (result.libraries || []).forEach((library: LibraryNode) => {
            const current = payload.libraries.find((item) => item.id === library.id);
            if (current) Object.assign(current, library); else payload.libraries.push(library);
          });
          (result.references || []).forEach((reference: any) => upsertRow(rowFromCatalogReference(reference)));
          bibliographyFiles.delete(batchId);
          health.textContent = `${result.imported} imported · ${result.linked || 0} Wasabi files linked · ${result.missing?.length || 0} missing · ${result.analyzeAutomatically ? 'analysis queued' : 'analysis deferred'}`;
          importButton.textContent = 'Imported'; setSaveState('bibliography imported'); renderTree(search.value);
        } catch (error) {
          importButton.disabled = false; importButton.textContent = 'Import references';
          setSaveState(error instanceof Error ? error.message : 'Bibliography import failed', 'error');
        }
      });
      const storage = document.createElement('span'); storage.className = 'bibliography-storage-health';
      storage.textContent = `${data.storage?.linked || 0} linked · ${data.storage?.missing || 0} missing · ${data.storage?.withoutAttachment || 0} without file`;
      if (data.storage?.unavailable) storage.textContent += ' · Wasabi unavailable';
      controls.append(name, importButton, storage, analysisToggle); element.appendChild(controls);
      const preview = document.createElement('div'); preview.className = 'bibliography-tree-preview';
      const treeRoot: any = { children: new Map<string, any>(), files: [] };
      for (const entry of data.entries) {
        if (!entry.attachment) continue;
        let cursor = treeRoot;
        for (const segment of entry.attachment.directories || []) {
          if (!cursor.children.has(segment)) cursor.children.set(segment, { children: new Map<string, any>(), files: [] });
          cursor = cursor.children.get(segment);
        }
        cursor.files.push({ name: entry.attachment.filename, status: entry.attachment.status });
      }
      const appendTree = (node: any, container: HTMLElement) => {
        for (const [folderName, child] of [...node.children.entries()].sort(([left]: any, [right]: any) => left.localeCompare(right))) {
          const branch = document.createElement('details'); branch.open = true;
          const label = document.createElement('summary'); label.textContent = `${folderName}/`; branch.appendChild(label);
          const nested = document.createElement('div'); nested.className = 'bibliography-tree-children'; appendTree(child, nested); branch.appendChild(nested); container.appendChild(branch);
        }
        for (const file of node.files) {
          const row = document.createElement('div'); row.className = 'bibliography-tree-file';
          const label = document.createElement('span'); label.textContent = file.name;
          const status = document.createElement('small'); status.textContent = file.status; status.dataset.status = file.status;
          row.append(label, status); container.appendChild(row);
        }
      };
      appendTree(treeRoot, preview);
      if (!preview.childElementCount) preview.textContent = 'No attachment paths found; references will use the fallback folder.';
      element.appendChild(preview);
      const list = document.createElement('div'); list.className = 'bibliography-pod-list';
      for (const entry of data.entries) {
        const row = document.createElement('article');
        const kind = document.createElement('span'); kind.textContent = entry.type || 'entry';
        const copy = document.createElement('div');
        const heading = document.createElement('strong'); heading.textContent = entry.fields?.title || 'Untitled reference';
        const author = document.createElement('small');
        author.textContent = (entry.fields?.author || []).map((person:any) => [person.lastName, person.firstName].filter(Boolean).join(', ')).join(' · ') || 'Author missing';
        copy.append(heading, author);
        const key = document.createElement('code'); key.textContent = `@${entry.key || 'missing-key'}`;
        row.append(kind, copy, key); list.appendChild(row);
      }
      element.appendChild(list);
    } };
  };

  const tabIconSvgForPanel = (panelId: string, componentName = ''): string => {
    const key = `${componentName} ${panelId}`.toLowerCase();
    if (key.includes('catalog')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="3" y="3.5" width="12" height="11" rx="1.5"></rect><path d="M3 7h12M7.5 7v7.5"></path></svg>';
    if (key.includes('ghost')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 14.5V8.5a4.5 4.5 0 0 1 9 0v6l-1.8-1.2-1.7 1.2-1.7-1.2-1.8 1.2-2-1.2Z"></path><circle cx="7.4" cy="8.2" r="0.65" fill="currentColor" stroke="none"></circle><circle cx="10.6" cy="8.2" r="0.65" fill="currentColor" stroke="none"></circle></svg>';
    if (key.includes('maintain')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3.5 5.5h11M3.5 9h11M3.5 12.5h11"></path><circle cx="6.5" cy="5.5" r="1.4" fill="var(--chrome)"></circle><circle cx="11.5" cy="9" r="1.4" fill="var(--chrome)"></circle><circle cx="7.5" cy="12.5" r="1.4" fill="var(--chrome)"></circle></svg>';
    if (key.includes('graph')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="4.5" cy="9" r="1.75"></circle><circle cx="13" cy="4.5" r="1.75"></circle><circle cx="13" cy="13.5" r="1.75"></circle><path d="m6.1 8.1 5.3-2.7M6.1 9.9l5.3 2.7"></path></svg>';
    if (key.includes('search')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="8" cy="8" r="4.5"></circle><path d="m11.5 11.5 3.5 3.5"></path></svg>';
    if (key.includes('agent')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2.5 10.6 7.4 15.5 9l-4.9 1.6L9 15.5l-1.6-4.9L2.5 9l4.9-1.6Z"></path></svg>';
    if (key.includes('annotation')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 13.5 7.5 13 14 6.5 11.5 4 5 10.5 4 13.5Z"></path></svg>';
    if (key.includes('structure')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 5h10M4 9h7M4 13h9"></path></svg>';
    if (key.includes('text:')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 4h9M4.5 7.5h9M4.5 11h6.5M4.5 14.5h4.5"></path></svg>';
    if (key.includes('bibliography')) return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4.5h9.5v9.5H4zM6.5 4.5v9.5"></path></svg>';
    return '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M5 3.5h5.5L13.5 6.5v8H5z"></path><path d="M10.5 3.5v3h3"></path></svg>';
  };

  const createSeshatTabRenderer = (panelId: string): ITabRenderer => {
    const element = document.createElement('div');
    element.className = 'seshat-dv-tab';
    const icon = document.createElement('span');
    icon.className = 'seshat-dv-tab-icon';
    const label = document.createElement('span');
    label.className = 'seshat-dv-tab-label';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'seshat-dv-tab-close';
    closeBtn.setAttribute('aria-label', 'Close tab');
    closeBtn.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 3 6 6M9 3 3 9"></path></svg>';
    element.append(icon, label, closeBtn);
    let disposeTitle: { dispose(): void } | undefined;
    return {
      element,
      init(params) {
        const componentName = String((params.api as any)?.panel?.view?.contentComponent || '');
        icon.innerHTML = tabIconSvgForPanel(panelId, componentName);
        const syncTitle = (title?: string) => {
          const text = String(title || params.api.title || '').trim() || 'Tab';
          label.textContent = text;
          element.title = text;
        };
        syncTitle(params.api.title);
        disposeTitle = params.api.onDidTitleChange((event) => syncTitle(event.title));
        closeBtn.addEventListener('pointerdown', (event) => event.stopPropagation());
        closeBtn.addEventListener('click', (event) => { event.stopPropagation(); params.api.close(); });
      },
      dispose() {
        disposeTitle?.dispose();
      },
    };
  };

  api = createDockview(host, {
    className: 'seshat-dockview',
    scrollbars: 'native',
    singleTabMode: 'default',
    defaultTabComponent: 'seshat-tab',
    createTabComponent: (options) => createSeshatTabRenderer(options.id),
    createComponent: (options) => {
      const name = options.name;
      if (name === 'catalog') {
        const element = panel('catalog-pod');
        return { element, init() { window.requestAnimationFrame(() => mountCatalog(element)); }, dispose() {
          cleanupCatalogThemeListener?.();
          catalogTable?.destroy();
          catalogTable = null;
        } };
      }
      if (name === 'document-preview') return previewRenderer(options.id);
      if (name.startsWith('document:')) return documentRenderer(name.slice('document:'.length), options.id);
      if (name.startsWith('text:')) return derivativeRenderer(name.slice('text:'.length), 'text',options.id);
      if (name.startsWith('structure:')) return derivativeRenderer(name.slice('structure:'.length), 'structure',options.id);
      if (name.startsWith('tool:')) {
        const [, kind, referenceId] = name.split(':');
        return toolRenderer(kind as ToolKind, referenceId || undefined, options.id);
      }
      if (name.startsWith('bibliography:')) return bibliographyRenderer(name.slice('bibliography:'.length), options.id);
      return toolRenderer('analysis', undefined, options.id);
    },
  });
  const TOOL_DRAG_MIME = 'application/x-seshat-open-tool';
  const openDragIds = (event:DragEvent):string[] => { try { const value=JSON.parse(event.dataTransfer?.getData('application/x-seshat-open-references') || '[]'); return Array.isArray(value) ? value.filter((id) => typeof id === 'string' && references.has(id)) : []; } catch { return []; } };
  api.onUnhandledDragOverEvent((event) => {
    const types = event.nativeEvent.dataTransfer?.types;
    if (types?.includes('application/x-seshat-open-references') || types?.includes(TOOL_DRAG_MIME)) event.accept();
  });
  api.onDidDrop((event) => {
    const direction=({top:'above',bottom:'below',left:'left',right:'right',center:'within'} as const)[event.position];
    const referencePanel=event.panel || event.group?.activePanel || api.activePanel;
    const draggedTool = event.nativeEvent.dataTransfer?.getData(TOOL_DRAG_MIME) as ToolKind | '';
    if (draggedTool) {
      event.nativeEvent.preventDefault();
      if (draggedTool === 'ghost' && !payload.ghostSearchEnabled) return;
      const toolTitles: Record<string, string> = { agent: 'AI agent', graph: 'Knowledge Graph', search: 'Corpus Search', ghost: 'Ghost Libraries', maintain: 'Maintain Library' };
      const title = toolTitles[draggedTool] || draggedTool;
      const panelId = draggedTool === 'graph' ? 'tool-knowledge-graph' : draggedTool === 'ghost' ? 'tool-ghost-global' : draggedTool === 'maintain' ? 'tool-maintain-global' : `tool-${draggedTool}-drop-${Date.now()}`;
      const existing = api.getPanel(panelId);
      if (existing) {
        existing.api.moveTo({ group: event.group, position: event.position });
        existing.api.setActive();
        return;
      }
      api.addPanel({
        id: panelId,
        component: `tool:${draggedTool}:`,
        title,
        position: referencePanel ? { referencePanel, direction } : undefined,
      });
      return;
    }
    const ids=openDragIds(event.nativeEvent); if (!ids.length) return; event.nativeEvent.preventDefault();
    let targetPanel = referencePanel;
    ids.forEach((id,index) => { const reference=references.get(id); if (!reference) return; const panel=api.addPanel({ id:`document-drop-${id}-${Date.now()}-${index}`,component:`document:${id}`,title:plainInlineTitle(reference.title),position:targetPanel ? {referencePanel:targetPanel,direction:index === 0 ? direction : 'within'} : undefined }); targetPanel=panel; });
    activeReference=ids[0]; renderProperties(activeReference); setSaveState(`${ids.length} item${ids.length === 1 ? '' : 's'} opened in pods`);
  });

  const addPanel = (id: string, component: string, title: string, direction: 'right' | 'below' | 'within' = 'right') => {
    const existing = api.getPanel(id);
    if (existing) { existing.api.setActive(); return existing; }
    const referencePanel = api.activePanel || api.panels[api.panels.length - 1];
    return api.addPanel({ id, component, title:plainInlineTitle(title), position: referencePanel ? { referencePanel, direction } : undefined });
  };

  function renderProperties(referenceId: string | null) {
    if (!propertiesContent) return;
    const row = referenceId ? references.get(referenceId) : undefined; propertiesContent.replaceChildren();
    if (!row) { const empty = document.createElement('p'); empty.className = 'property-empty'; empty.textContent = 'Select an item to inspect its full record.'; propertiesContent.appendChild(empty); return; }
    const form = document.createElement('form'); form.className = 'property-form';
    const field = (labelText: string, key: keyof Pick<ReferenceRow,'title'|'citeKey'|'year'|'language'|'publisher'|'publisherPlace'|'url'|'abstract'|'isbn'>) => {
      const label = document.createElement('label'); label.className = 'property-field'; const caption = document.createElement('span'); caption.textContent = labelText;
      const input = key==='abstract'?document.createElement('textarea'):document.createElement('input'); input.value = String(row[key] || ''); input.disabled = row.access === 'viewer';
      if(key==='year'){input.inputMode='text';input.placeholder='e.g. 2024 or -350';input.title='Negative years represent BCE; year 0 is not used.';}
      input.addEventListener('change',() => { (row as any)[key] = key === 'year' ? (parsePublicationYear(input.value) ?? input.value) : input.value; refreshTable(); renderTree(search?.value || ''); scheduleSave(row); });
      label.append(caption,input);
      if (input instanceof HTMLInputElement && ['publisher','publisherPlace','language'].includes(key)) {
        const suggestionKey = key === 'publisherPlace' ? 'place' : key;
        attachMetadataSuggestions(input,label,() => valueSuggestions(suggestionKey),(value) => { input.value = value; input.dispatchEvent(new Event('change',{ bubbles:true })); });
      }
      form.appendChild(label);
    };
    const biblatexField=(definition:(typeof BIBLATEX_FIELD_OPTIONS)[number])=>{const coreKey=definition.key==='location'?'publisherPlace':definition.key;const core=new Set(['title','year','language','publisher','publisherPlace','url','abstract','isbn']);if(core.has(coreKey)){field(definition.label,coreKey as any);return;}const label=document.createElement('label');label.className='property-field';const caption=document.createElement('span');caption.textContent=definition.label;const input=['note','annotation'].includes(definition.key)?document.createElement('textarea'):document.createElement('input');input.value=row.bibliographicFields[definition.key]||'';input.disabled=row.access==='viewer';input.addEventListener('change',()=>{const value=input.value.trim();if(value)row.bibliographicFields[definition.key]=value;else delete row.bibliographicFields[definition.key];refreshTable();scheduleSave(row);});label.append(caption,input);if(input instanceof HTMLInputElement&&['journaltitle','booktitle','maintitle','eventtitle','venue','institution','organization','school','series'].includes(definition.key)){attachMetadataSuggestions(input,label,()=>valueSuggestions(definition.key),(value)=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));});}form.appendChild(label);};
    const typeField = () => {
      const label = document.createElement('label'); label.className = 'property-field'; const caption = document.createElement('span'); caption.textContent = 'Type';
      const select = document.createElement('select'); select.disabled = row.access === 'viewer';
      BIBLATEX_ENTRY_TYPE_OPTIONS.forEach((entryType) => { const option = document.createElement('option'); option.value = entryType.value; option.textContent = entryType.label; option.title = entryType.description; option.selected = row.type === entryType.value; select.appendChild(option); });
      select.addEventListener('change',() => { row.type = normalizeBibliographicType(select.value); refreshTable(); scheduleSave(row); renderProperties(row.id); });
      label.append(caption,select); form.appendChild(label);
    };
    field('Title','title'); field('Cite key','citeKey'); typeField();
    const section = (title: string, addTitle: string, onAdd: () => void) => {
      const block = document.createElement('section'); block.className = 'property-section'; const header = document.createElement('header'); const label = document.createElement('span'); label.textContent = title;
      const add = document.createElement('button'); add.type = 'button'; add.textContent = '+'; add.title = addTitle; add.disabled = row.access === 'viewer'; add.addEventListener('click',onAdd); header.append(label,add); block.appendChild(header); form.appendChild(block); return block;
    };
    const people = section('Persons','Add or edit persons and their roles',() => openContributorEditor(row));
    row.contributors.forEach((person) => { const item = document.createElement('button'); item.type = 'button'; item.className = 'property-person'; item.disabled = row.access === 'viewer'; item.textContent = `${person.role || 'author'} · ${person.family || person.literal || ''}${person.given ? `, ${person.given}` : ''}`; item.addEventListener('click',() => openContributorEditor(row)); people.appendChild(item); });
    biblatexFieldsFor(row.type).filter((definition)=>definition.key!=='title').forEach(biblatexField);
    const zoteroTagBlock = section('Instrumentation / Zotero', 'Managed in Zotero (pull-only)', () => undefined);
    zoteroTagBlock.querySelector('button')?.remove();
    const zoteroTagsWrap = document.createElement('div');
    zoteroTagsWrap.className = 'property-token-wrap';
    (row.tagList || []).forEach((tag) => {
      const token = document.createElement('span');
      const kind = classifyTagKind(tag, payload.tagRules);
      token.className = `property-token ${kind === 'orchestration' ? 'property-token-orch' : 'property-token-zotero'}`;
      token.textContent = tag;
      zoteroTagsWrap.appendChild(token);
    });
    if (!(row.tagList || []).length) {
      const emptyTag = document.createElement('span'); emptyTag.className = 'property-muted-note'; emptyTag.textContent = 'No Zotero tags'; zoteroTagsWrap.appendChild(emptyTag);
    }
    zoteroTagBlock.appendChild(zoteroTagsWrap);

    const saveItemTopics = async (nextTopics: string[]) => {
      row.seshatTags = nextTopics;
      renderProperties(row.id);
      setSaveState('saving Seshat topics…', 'saving');
      const res = await fetch('/api/library/maintenance/tags', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'set-item-topics', referenceId: row.id, topics: nextTopics }),
      });
      setSaveState(res.ok ? 'Seshat topics saved (Zotero untouched)' : 'Could not save topics', res.ok ? undefined : 'error');
    };
    const seshatTopicBlock = section('Seshat Topics (local only)', 'Add Seshat-only thematic topic', () => {
      const added = window.prompt('Add Seshat topic (never pushed to Zotero):')?.trim();
      if (!added) return;
      const next = [...new Set([...(row.seshatTags || []), added])];
      void saveItemTopics(next);
    });
    const seshatTopicsWrap = document.createElement('div');
    seshatTopicsWrap.className = 'property-token-wrap';
    (row.seshatTags || []).forEach((topic) => {
      const token = document.createElement('span');
      token.className = 'property-token property-token-seshat';
      const customColor = payload.tagRules?.[topic]?.color;
      if (customColor) {
        token.style.setProperty('--tag-color', customColor);
        token.classList.add('has-custom-color');
      }
      token.textContent = topic;
      if (row.access !== 'viewer') {
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'property-token-remove';
        rm.textContent = '×';
        rm.title = `Remove "${topic}"`;
        rm.addEventListener('click', () => void saveItemTopics((row.seshatTags || []).filter((item) => item !== topic)));
        token.appendChild(rm);
      }
      seshatTopicsWrap.appendChild(token);
    });
    if (!(row.seshatTags || []).length) {
      const emptyTopic = document.createElement('span'); emptyTopic.className = 'property-muted-note'; emptyTopic.textContent = 'No Seshat-only topics yet'; seshatTopicsWrap.appendChild(emptyTopic);
    }
    seshatTopicBlock.appendChild(seshatTopicsWrap);

    const keywords = section('Keywords','Keywords are managed in the cloud at left',() => undefined);
    keywords.querySelector('button')?.remove(); row.keywords.forEach((keyword) => { const token = document.createElement('div'); token.className = 'property-token'; const color = payload.keywordStyles[keyword]; if (color) token.style.boxShadow = `inset 3px 0 ${color}`; token.textContent = keyword; keywords.appendChild(token); });
    propertiesContent.appendChild(form);
  }

  const controller = {
    openCatalog() { addPanel('catalog', 'catalog', 'Catalog', 'within'); },
    openDocument(referenceId: string, split = false) {
      const phone=isPhoneLayout();if(phone){window.dispatchEvent(new CustomEvent('seshat:set-sidebar',{detail:{collapsed:true}}));root.classList.remove('properties-open');closePhoneAuxiliaryPanels();}
      activeReference = referenceId; const ref = references.get(referenceId); if (!ref) return; renderProperties(referenceId); if(!phone)root.classList.add('properties-open');
      lastRead[referenceId] = Date.now();
      window.localStorage.setItem(TREE_LAST_READ_KEY, JSON.stringify(lastRead));
      ref.lastReadAt = new Date(lastRead[referenceId]).toISOString();
      void fetch(`/api/library/${encodeURIComponent(referenceId)}/reading-state`,{method:'PATCH'}).catch(()=>undefined);
      const recentlyReadTotal=root.querySelector<HTMLElement>('.recently-read-folder-node b');if(recentlyReadTotal)recentlyReadTotal.textContent=String(payload.references.filter((item)=>lastReadTimestamp(item.lastReadAt)>0).length);
      if (treeOrder === 'recent') renderTree(search.value);
      if (activeVirtualFolder === 'recently-read') { refreshTable();renderTree(search.value); }
      if (split&&!phone) { addPanel(`document-split-${referenceId}-${Date.now()}`, `document:${referenceId}`, ref.title, 'right'); return; }
      const existing = api.getPanel('document-preview');
      if (existing) { previewRender?.(referenceId); existing.api.setTitle(plainInlineTitle(ref.title)); existing.api.setActive(); }
      else addPanel('document-preview', 'document-preview', ref.title, 'right');
      if(phone)maximizePhonePanel('document-preview');
    },
    openDerivative(referenceId: string, kind: 'text' | 'structure') { const ref = references.get(referenceId);const panelId=`${kind}-${referenceId}`;closePhoneAuxiliaryPanels(panelId);addPanel(panelId, `${kind}:${referenceId}`, `${kind === 'text' ? 'Text' : 'Structure'} · ${ref?.title || ''}`, 'right');maximizePhonePanel(panelId); },
    openTool(kind: ToolKind, referenceId: string | null | undefined = activeReference || undefined) {
      if (kind === 'ghost' && !payload.ghostSearchEnabled) return;
      const globalGraph = kind === 'graph' && referenceId === null;
      const effectiveReferenceId = globalGraph || kind === 'ghost' ? undefined : referenceId || undefined;
      const suffix = effectiveReferenceId || 'global';
      let title = kind === 'agent' ? 'AI agent' : kind[0].toUpperCase() + kind.slice(1);
      if (kind === 'graph') title = globalGraph ? 'Knowledge Graph' : 'Graph';
      if (kind === 'search') title = 'Corpus Search';
      if (kind === 'maintain') {
        const panelId = 'tool-maintain-global';
        const existing = api.getPanel(panelId);
        if (existing) { existing.api.setActive(); maximizePhonePanel(panelId); return; }
        closePhoneAuxiliaryPanels(panelId);
        addPanel(panelId, 'tool:maintain:', 'Maintain Library', 'right');
        maximizePhonePanel(panelId);
        return;
      }
      if (kind === 'ghost') {
        const panelId = 'tool-ghost-global';
        const existing = api.getPanel(panelId);
        if (existing) { existing.api.setActive(); maximizePhonePanel(panelId); return; }
        closePhoneAuxiliaryPanels(panelId);
        addPanel(panelId, 'tool:ghost:', 'Ghost Libraries', 'right');
        maximizePhonePanel(panelId);
        return;
      }
      if (kind === 'graph') {
        const panelId = globalGraph ? 'tool-knowledge-graph' : 'tool-graph';
        const existing = api.getPanel(panelId);
        if (existing) {
          if (effectiveReferenceId) window.dispatchEvent(new CustomEvent('seshat:active-reference-changed', { detail: { referenceId: effectiveReferenceId } }));
          existing.api.setActive();maximizePhonePanel(panelId);
          return;
        }
        closePhoneAuxiliaryPanels(panelId);addPanel(panelId, `tool:${kind}:${effectiveReferenceId || ''}`, title, 'right');maximizePhonePanel(panelId);
        return;
      }
      const panelId=`tool-${kind}-${suffix}`;closePhoneAuxiliaryPanels(panelId);addPanel(panelId, `tool:${kind}:${effectiveReferenceId || ''}`, title, 'right');maximizePhonePanel(panelId);
    },
    openBibliography(batchId: string, title = 'Bibliography') { const panelId=`bibliography-${batchId}`;closePhoneAuxiliaryPanels(panelId);addPanel(panelId, `bibliography:${batchId}`, title, 'right');maximizePhonePanel(panelId); },
  };

  window.addEventListener('seshat:request-edit-annotation',((event:CustomEvent<{referenceId?:string;annotationId?:string}>)=>{
    const referenceId=event.detail?.referenceId,annotationId=event.detail?.annotationId;if(!referenceId||!annotationId||!references.has(referenceId))return;
    const panelId=`tool-annotation-${referenceId}`,existing=api.getPanel(panelId);
    if(existing){existing.api.setActive();maximizePhonePanel(panelId);window.dispatchEvent(new CustomEvent('seshat:edit-annotation',{detail:{referenceId,annotationId}}));return;}
    pendingAnnotationEdits.set(referenceId,annotationId);controller.openTool('annotation',referenceId);
  }) as EventListener);

  async function deleteReference(referenceId: string) {
    const reference = references.get(referenceId);
    if (!reference) return;
    const timer = saveTimers.get(referenceId);
    if (timer) window.clearTimeout(timer);
    saveTimers.delete(referenceId);
    const activityId = `delete-${referenceId}`;
    updateActivity(activityId, { state: 'working', message: `${reference.title} · deleting catalog entry and Wasabi files` });
    setSaveState('deleting…', 'saving');
    try {
      const response = await fetch(`/api/library/${referenceId}`, { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Delete failed');
      api.panels.filter((item) => item.id.includes(referenceId)).forEach((item) => item.api.close());
      references.delete(referenceId);
      committed.delete(referenceId);
      selectedReferences.delete(referenceId);
      const index = payload.references.findIndex((item) => item.id === referenceId);
      if (index >= 0) payload.references.splice(index, 1);
      if (activeReference === referenceId) activeReference = null;
      refreshTable();
      renderTree(search?.value || '');
      updateActivity(activityId, { state: 'complete', message: `${reference.title} · deleted from catalog and Wasabi` });
      setSaveState('deleted');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Delete failed';
      updateActivity(activityId, { state: 'error', message: `${reference.title} · ${message}` });
      setSaveState(message, 'error');
    }
  }

  const resize = new ResizeObserver(([entry]) => api.layout(entry.contentRect.width, entry.contentRect.height));
  resize.observe(host);
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try { api.fromJSON(JSON.parse(saved)); }
    catch { api.clear(); controller.openCatalog(); }
  } else controller.openCatalog();
  api.onDidLayoutChange(() => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(api.toJSON()));
  });

  let contextMenu: HTMLElement | null = null;
  const closeContextMenu = () => { contextMenu?.remove(); contextMenu = null; };
  const openContextMenu = (event: MouseEvent, items: ContextMenuItem[]) => {
    event.preventDefault(); event.stopPropagation(); closeContextMenu();
    const buildMenu=(entries:ContextMenuItem[],nested=false,searchable=false,placeholder='Filter…')=>{const menu = document.createElement('div'); menu.className = nested?'seshat-context-menu context-submenu':'seshat-context-menu';menu.classList.toggle('context-searchable',searchable); menu.setAttribute('role', 'menu');
    let filter:HTMLInputElement|null=null;if(searchable){filter=document.createElement('input');filter.type='search';filter.className='context-menu-search';filter.placeholder=placeholder;filter.setAttribute('aria-label',placeholder);menu.appendChild(filter);}
    entries.forEach((item) => {
      const wrap=document.createElement('div');wrap.className='context-menu-item';const button = document.createElement('button'); button.type = 'button'; button.setAttribute('role', 'menuitem');
      button.dataset.searchText=normalize(item.searchText||item.label);if (item.swatch) { const swatch = document.createElement('i'); swatch.className = 'context-swatch'; swatch.style.background = item.swatch; button.appendChild(swatch); }
      if(item.checked!==undefined){const check=document.createElement('i');check.className='context-check';check.textContent=item.checked?'✓':'';button.appendChild(check);}button.append(item.label);if(item.shortcut){const shortcut=document.createElement('kbd');shortcut.className='context-shortcut';shortcut.textContent=item.shortcut;button.appendChild(shortcut);}if(item.children?.length){const arrow=document.createElement('span');arrow.className='context-arrow';arrow.textContent='›';button.appendChild(arrow);const submenu=buildMenu(item.children,true,Boolean(item.searchable),item.searchPlaceholder||'Filter…');const place=()=>{const bounds=button.getBoundingClientRect(),menuWidth=260;const proposed=bounds.right+menuWidth<=window.innerWidth-6?bounds.right-3:bounds.left-menuWidth+3;submenu.style.left=`${Math.max(6,Math.min(window.innerWidth-menuWidth-6,proposed))}px`;const menuHeight=Math.min(submenu.scrollHeight||620,window.innerHeight-12);submenu.style.top=`${Math.max(6,Math.min(bounds.top-5,window.innerHeight-menuHeight-6))}px`;};wrap.addEventListener('pointerenter',place);button.addEventListener('focus',place);wrap.append(button,submenu);}else wrap.appendChild(button);
      button.disabled = Boolean(item.disabled); button.classList.toggle('danger', Boolean(item.danger));
      if(item.action)button.addEventListener('click', () => { closeContextMenu(); void item.action?.(); }); menu.appendChild(wrap);
    });if(filter){const apply=()=>{const query=normalize(filter!.value);const visit=(branch:HTMLElement):boolean=>{let matched=false;[...branch.children].forEach((child)=>{if(!(child instanceof HTMLElement)||!child.classList.contains('context-menu-item'))return;const button=child.querySelector<HTMLButtonElement>(':scope > button');const submenu=child.querySelector<HTMLElement>(':scope > .context-submenu');const descendant=submenu?visit(submenu):false;const own=!query||Boolean(button?.dataset.searchText?.includes(query));child.hidden=Boolean(query)&&!own&&!descendant;if(!child.hidden)matched=true;});return matched;};visit(menu);};filter.addEventListener('input',apply);filter.addEventListener('keydown',(keyboardEvent)=>{keyboardEvent.stopPropagation();if(keyboardEvent.key==='Escape')closeContextMenu();});}
    return menu;};
    const menu=buildMenu(items);
    root.appendChild(menu); contextMenu = menu;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(event.clientX, window.innerWidth - bounds.width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(event.clientY, window.innerHeight - bounds.height - 6))}px`;
  };
  document.addEventListener('pointerdown', (event) => { if (contextMenu && !contextMenu.contains(event.target as Node)) closeContextMenu(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeContextMenu(); });
  window.addEventListener('blur', closeContextMenu);

  const keywordPalette = ['#e85d75','#e8953d','#d5b93f','#61a45f','#39a6a3','#578bd8','#8b70d6','#c45aa7'];
  const patchKeyword = async (action: 'color' | 'rename' | 'delete', keyword: string, value?: string) => {
    const response = await fetch('/api/library/keywords', { method:'PATCH', headers:{'content-type':'application/json'}, body:JSON.stringify({ action, keyword, value, color:value }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Keyword update failed');
    if (action === 'color' && value) payload.keywordStyles[keyword] = value;
    if (action === 'rename' && value) {
      payload.references.forEach((reference) => { reference.keywords = [...new Set(reference.keywords.map((item) => item === keyword ? value : item))]; });
      if (payload.keywordStyles[keyword]) payload.keywordStyles[value] = payload.keywordStyles[keyword];
      delete payload.keywordStyles[keyword]; if (activeKeyword === keyword) activeKeyword = value;
    }
    if (action === 'delete') {
      payload.references.forEach((reference) => { reference.keywords = reference.keywords.filter((item) => item !== keyword); });
      delete payload.keywordStyles[keyword]; if (activeKeyword === keyword) activeKeyword = null;
    }
    refreshTable(); renderTree(search.value); renderKeywordCloud();
  };
  const keywordMenuItems = (keyword: string) => [
    { label:'Rename keyword…', action:async () => { const next = await requestText('Rename keyword','Keyword',keyword); if (next && next !== keyword) { try { await patchKeyword('rename',keyword,next); setSaveState('keyword renamed'); } catch (error) { setSaveState(error instanceof Error ? error.message : 'Keyword update failed','error'); } } } },
    ...keywordPalette.map((color, index) => ({ label:`Assign color ${index + 1}`, swatch:color, action:async () => { try { await patchKeyword('color',keyword,color); setSaveState('keyword color saved'); } catch (error) { setSaveState(error instanceof Error ? error.message : 'Keyword update failed','error'); } } })),
    { label:'Delete keyword', danger:true, action:async () => { if (!window.confirm(`Delete “${keyword}” from every item?`)) return; try { await patchKeyword('delete',keyword); setSaveState('keyword deleted'); } catch (error) { setSaveState(error instanceof Error ? error.message : 'Keyword update failed','error'); } } },
  ];
  function renderKeywordCloud() {
    if (!keywordCloud) return;
    const query = normalize(keywordFilter?.value || '');
    const facets = catalogKeywordFacets(payload.references);
    keywordCount && (keywordCount.textContent = String(facets.length));
    keywordCloud.replaceChildren();

    const matching = facets.filter(({ label }) => !query || normalize(label).includes(query));
    const seshatTopicFacets = matching.filter((f) => f.fromSeshatTopic);
    const orchFacets = matching.filter((f) => !f.fromSeshatTopic && f.fromTag && classifyTagKind(f.label, payload.tagRules) === 'orchestration');
    const otherFacets = matching.filter((f) => !f.fromSeshatTopic && !(f.fromTag && classifyTagKind(f.label, payload.tagRules) === 'orchestration'));

    const appendSection = (headingText: string, list: typeof matching, mode: 'seshat' | 'orch' | 'other') => {
      if (!list.length) return;
      const heading = document.createElement('div');
      heading.className = 'keyword-section-heading';
      heading.textContent = `${headingText} (${list.length})`;
      keywordCloud.appendChild(heading);

      for (const { label: keyword, count, fromKeyword, fromTag } of list) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'keyword-chip';
        chip.classList.toggle('active', activeKeyword === keyword);
        chip.setAttribute('aria-pressed',String(activeKeyword===keyword));
        chip.classList.toggle('is-tag', fromTag && mode !== 'orch' && mode !== 'seshat');
        chip.classList.toggle('is-keyword', fromKeyword);
        chip.classList.toggle('is-orchestration', mode === 'orch');
        chip.classList.toggle('is-seshat-topic', mode === 'seshat');

        const topicColor = payload.tagRules?.[keyword]?.color || payload.keywordStyles[keyword];
        if (topicColor) {
          if (mode === 'seshat') {
            chip.style.setProperty('--tag-color', topicColor);
            chip.classList.add('has-custom-color');
          }
          const dot = document.createElement('i');
          dot.className = 'keyword-dot';
          dot.style.setProperty('--keyword-color', topicColor);
          chip.appendChild(dot);
        }

        chip.title = `${count} item${count === 1 ? '' : 's'} · ${mode === 'seshat' ? 'Seshat topic' : mode === 'orch' ? 'Orchestration' : fromTag ? 'tag' : 'keyword'}${fromKeyword ? ' · right-click to edit' : ''}`;
        const label = document.createElement('span');
        label.textContent = keyword;
        const total = document.createElement('small');
        total.textContent = String(count);
        chip.append(label, total);
        chip.addEventListener('click', () => {
          activeKeyword = activeKeyword === keyword ? null : keyword;
          refreshTable();
          renderTree(search?.value || '');
          renderKeywordCloud();
        });
        if (fromKeyword) chip.addEventListener('contextmenu', (event) => openContextMenu(event, keywordMenuItems(keyword)));
        keywordCloud.appendChild(chip);
      }
    };

    appendSection('Seshat Topics', seshatTopicFacets, 'seshat');
    appendSection('Orchestration', orchFacets, 'orch');
    appendSection('Keywords', otherFacets, 'other');
  }

  const openSmartFolderEditor = (existing?: SmartFolderNode) => {
    const dialog = dialogShell(existing ? `Edit smart folder · ${existing.name}` : 'New smart folder'); dialog.classList.add('smart-folder-dialog');
    const form = document.createElement('form'); form.className = 'smart-folder-editor';
    const intro = document.createElement('p'); intro.textContent = 'All filled criteria are combined. Results update automatically whenever item metadata changes.';
    const fields = document.createElement('div'); fields.className = 'smart-folder-fields';
    const inputs = new Map<string, HTMLInputElement>();
    const addField = (key: string, labelText: string, value = '', options: { placeholder?: string; type?: string; step?: string; min?: string; suggestions?: () => MetadataSuggestion<string>[] } = {}) => {
      const label = document.createElement('label'); const caption = document.createElement('span'); caption.textContent = labelText;
      const input = document.createElement('input'); input.type = options.type || 'text'; input.value = value; input.placeholder = options.placeholder || ''; input.autocomplete = 'off';
      if (options.step) input.step = options.step; if (options.min) input.min = options.min;
      label.append(caption,input); if (options.suggestions) attachMetadataSuggestions(input,label,options.suggestions,(selected) => { input.value = selected; });
      fields.appendChild(label); inputs.set(key,input); return input;
    };
    const filters = existing?.filters || {};
    const name = addField('name','Folder name',existing?.name || '',{ placeholder:'e.g. Oxford · Ancient philosophy' }); name.required = true; name.maxLength = 160;
    addField('author','Author / person',filters.author || '',{ placeholder:'Name contains…', suggestions:() => contributorSuggestions().map((suggestion) => ({ label:suggestion.label,detail:suggestion.detail,value:suggestion.label })) });
    addField('publisher','Publisher',filters.publisher || '',{ placeholder:'Publisher contains…', suggestions:() => valueSuggestions('publisher') });
    addField('publication','Journal / publication',filters.publication || '',{ placeholder:'Journal, book or proceedings…', suggestions:() => valueSuggestions('publication') });
    addField('place','Place / venue',filters.place || '',{ placeholder:'Place contains…', suggestions:() => valueSuggestions('place') });
    addField('series','Series',filters.series || '',{ placeholder:'Series contains…', suggestions:() => valueSuggestions('series') });
    addField('language','Language',filters.language || '',{ placeholder:'e.g. es, en, de…', suggestions:() => valueSuggestions('language') });
    addField('yearFrom','Year from',filters.yearFrom === undefined ? '' : String(filters.yearFrom),{ type:'number', step:'1', placeholder:'Including BCE: -350' });
    addField('yearTo','Year up to',filters.yearTo === undefined ? '' : String(filters.yearTo),{ type:'number', step:'1', placeholder:'Inclusive' });
    addField('sizeMinMb','Minimum size (MB)',filters.sizeMinBytes === undefined ? '' : String(Math.round(filters.sizeMinBytes / 104857.6) / 10),{ type:'number', step:'0.1', min:'0' });
    addField('sizeMaxMb','Maximum size (MB)',filters.sizeMaxBytes === undefined ? '' : String(Math.round(filters.sizeMaxBytes / 104857.6) / 10),{ type:'number', step:'0.1', min:'0' });
    const status = document.createElement('p'); status.className = 'smart-folder-status'; status.setAttribute('aria-live','polite');
    const footer = document.createElement('footer'); const cancel = document.createElement('button'); cancel.type='button';cancel.textContent='Cancel';cancel.addEventListener('click',()=>dialog.close());
    const save = document.createElement('button'); save.type='submit';save.className='primary';save.textContent=existing?'Save smart folder':'Create smart folder';footer.append(cancel,save);
    form.append(intro,fields,status,footer); dialog.appendChild(form);
    form.addEventListener('submit',async(event)=>{
      event.preventDefault();
      const raw:Record<string,unknown>={};
      for(const key of ['author','publisher','publication','place','series','language','yearFrom','yearTo']){const value=inputs.get(key)?.value.trim();if(value)raw[key]=value;}
      for(const [inputKey,filterKey] of [['sizeMinMb','sizeMinBytes'],['sizeMaxMb','sizeMaxBytes']] as const){const value=Number(inputs.get(inputKey)?.value);if(Number.isFinite(value)&&value>=0&&inputs.get(inputKey)?.value!=='')raw[filterKey]=Math.round(value*1024*1024);}
      const normalizedFilters=normalizeSmartFolderFilters(raw);if(!smartFolderHasFilters(normalizedFilters)){status.textContent='Add at least one filter.';status.dataset.tone='error';return;}
      save.disabled=true;status.textContent='Saving…';status.dataset.tone='';
      try{
        const response=await fetch(existing?`/api/smart-folders/${existing.id}`:'/api/smart-folders',{method:existing?'PATCH':'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name.value.trim(),filters:normalizedFilters})});
        const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Could not save smart folder.');
        const saved=result.smartFolder as SmartFolderNode;if(existing)Object.assign(existing,saved);else payload.smartFolders.push(saved);
        activeLibrary=null;activeVirtualFolder=null;activeSmartFolder=saved.id;refreshTable();renderTree(search.value);controller.openCatalog();setSaveState(existing?'smart folder updated':'smart folder created');dialog.close();
      }catch(error){save.disabled=false;status.textContent=error instanceof Error?error.message:'Could not save smart folder.';status.dataset.tone='error';}
    });
    window.requestAnimationFrame(()=>name.focus());
  };

  const deleteSmartFolder = async (folder: SmartFolderNode) => {
    if(!await confirmAction('Delete smart folder',`Delete “${folder.name}”? No references will be deleted.`,'Delete smart folder'))return;
    try{const response=await fetch(`/api/smart-folders/${folder.id}`,{method:'DELETE'});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Could not delete smart folder.');
      payload.smartFolders=payload.smartFolders.filter((item)=>item.id!==folder.id);if(activeSmartFolder===folder.id)activeSmartFolder=null;refreshTable();renderTree(search.value);setSaveState('smart folder deleted');
    }catch(error){setSaveState(error instanceof Error?error.message:'Could not delete smart folder.','error');}
  };

  let lastTreeTap:{referenceId:string;time:number;x:number;y:number}|null=null;
  const renderTree = (query = '') => {
    refreshInboxAudit();
    tree.replaceChildren();
    const normalizedQuery = normalize(query);
    const alphabetical = (left: string, right: string) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
    const libraryLastRead = new Map<string, number>();
    payload.references.forEach((reference) => {
      const readAt = Number(lastRead[reference.id] || 0);
      if (!readAt) return;
      reference.libraryIds.forEach((libraryId) => libraryLastRead.set(libraryId, Math.max(readAt, libraryLastRead.get(libraryId) || 0)));
    });
    for (let pass = 0; pass < payload.libraries.length; pass += 1) {
      let changed = false;
      payload.libraries.forEach((library) => {
        if (!library.parentId) return;
        const readAt = libraryLastRead.get(library.id) || 0;
        if (readAt > (libraryLastRead.get(library.parentId) || 0)) { libraryLastRead.set(library.parentId, readAt); changed = true; }
      });
      if (!changed) break;
    }
    const sortLibraries = (left: LibraryNode, right: LibraryNode) => {
      if (treeOrder === 'za') return alphabetical(right.name, left.name);
      if (treeOrder === 'recent') return (libraryLastRead.get(right.id) || 0) - (libraryLastRead.get(left.id) || 0) || alphabetical(left.name, right.name);
      if (treeOrder === 'size') return right.itemCount - left.itemCount || alphabetical(left.name, right.name);
      return alphabetical(left.name, right.name);
    };
    const sortReferences = (left: ReferenceRow, right: ReferenceRow) => {
      if (treeOrder === 'za') return alphabetical(right.title, left.title);
      if (treeOrder === 'recent') return (lastRead[right.id] || 0) - (lastRead[left.id] || 0) || alphabetical(left.title, right.title);
      if (treeOrder === 'size') return right.sizeBytes - left.sizeBytes || alphabetical(left.title, right.title);
      return alphabetical(left.title, right.title);
    };
    const makeButton = (label: string, directCount: number, libraryId: string | null, recursiveCount = directCount, hideEmptyDirect = false) => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'tree-node';
      button.classList.toggle('active', !activeSmartFolder && !activeVirtualFolder && activeLibrary === libraryId); button.dataset.libraryId = libraryId || '';
      const text = document.createElement('span'); text.textContent = label;
      const counts = document.createElement('span'); counts.className = 'tree-counts';
      if (!(hideEmptyDirect && directCount === 0)) {
        const direct = document.createElement('b'); direct.className = 'tree-count-direct'; direct.textContent = String(directCount); direct.title = 'Items directly in this collection'; counts.appendChild(direct);
      }
      const recursive = document.createElement('b'); recursive.className = 'tree-count-recursive'; recursive.textContent = String(recursiveCount); recursive.title = 'Items in this collection and all nested folders'; counts.appendChild(recursive);
      button.append(text, counts); button.addEventListener('click', () => { activeSmartFolder = null; activeVirtualFolder=null; activeLibrary = libraryId; refreshTable(); renderTree(search.value); controller.openCatalog(); });
      return button;
    };
    const matched = payload.references.filter((reference) => !normalizedQuery || [reference.title, reference.contributorsDisplay, reference.citeKey, reference.tags, reference.publisher, reference.filename]
      .some((value) => normalize(value).includes(normalizedQuery)));
    const dragReferenceIds = (event: DragEvent) => referenceIdsFromDragData((mime)=>event.dataTransfer?.getData(mime)||'').filter((id)=>references.has(id));
    const moveLibrary = async (library: LibraryNode, parentId: string | null) => {
      const response = await fetch(`/api/libraries/${library.id}`, { method: 'PATCH', headers: {'content-type':'application/json'}, body: JSON.stringify({ parentId }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not move library.');
      library.parentId = result.library.parentId; renderTree(search.value);
    };
    const allButton = makeButton('All references', matched.length, null);
    allButton.addEventListener('dragover', (event) => { event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect='move';allButton.classList.add('drop-target'); });
    allButton.addEventListener('dragleave', () => allButton.classList.remove('drop-target'));
    allButton.addEventListener('drop', async (event) => {
      event.preventDefault(); allButton.classList.remove('drop-target');
      const referenceIds = dragReferenceIds(event);
      const library = payload.libraries.find((item) => item.id === event.dataTransfer?.getData('application/x-seshat-library'));
      try {
        if (referenceIds.length) await moveReferencesToCollection(referenceIds, null);
        else if (library) { await moveLibrary(library, null); setSaveState('library moved to root'); }
      } catch (error) { setSaveState(error instanceof Error ? error.message : 'Move failed', 'error'); }
    });
    tree.appendChild(allButton);
    const children = (parentId?: string) => payload.libraries.filter((library) => (library.parentId || undefined) === parentId).sort(sortLibraries);
    const createFolder = async (library: LibraryNode) => {
      const name = await requestText('Create folder', `Name inside “${library.name}”`, '', 'Create'); if (!name) return;
      const response = await fetch('/api/libraries', { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({ name, parentId: library.id }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setSaveState(result.error || 'Could not create folder', 'error'); return; }
      payload.libraries.push(result.library); renderTree(search.value); setSaveState('folder created');
    };
    const renameLibrary = async (library: LibraryNode) => {
      const kind = library.parentId ? 'folder' : 'library';
      const next = await requestText(`Rename ${kind}`, 'Name', library.name, 'Rename'); if (!next || next === library.name) return;
      const response = await fetch(`/api/libraries/${library.id}`, { method: 'PATCH', headers: {'content-type':'application/json'}, body: JSON.stringify({ name: next }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setSaveState(result.error || 'Rename failed', 'error'); return; }
      library.name = result.library.name; renderTree(search.value); setSaveState(`${kind} renamed`);
    };
    const shareLibrary = async (library: LibraryNode) => {
      const dialog = dialogShell('Share library');
      dialog.classList.add('share-search-dialog');
      const form = document.createElement('form'); form.className = 'dialog-share-search';
      const heading = document.createElement('p'); heading.textContent = `Share “${library.name}” with a registered Musiki user or group.`;
      const input = document.createElement('input'); input.type = 'search'; input.autocomplete = 'off'; input.placeholder = 'Search users, groups, course or year…'; input.setAttribute('aria-label', 'Search Musiki users and groups');
      const status = document.createElement('p'); status.className = 'share-search-status'; status.setAttribute('aria-live', 'polite');
      const results = document.createElement('div'); results.className = 'share-search-results'; results.setAttribute('role', 'listbox');
      const footer = document.createElement('footer');
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
      const manual = document.createElement('button'); manual.type = 'submit'; manual.className = 'primary'; manual.textContent = 'Share email'; manual.disabled = true;
      footer.append(cancel, manual); form.append(heading, input, status, results, footer); dialog.appendChild(form);

      let searchTimer = 0;
      let requestController: AbortController | null = null;
      const setBusy = (busy: boolean) => {
        input.disabled = busy;
        results.querySelectorAll<HTMLButtonElement>('button').forEach((button) => { button.disabled = busy; });
        manual.disabled = busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim());
      };
      const submitTarget = async (target: ShareTarget) => {
        const emails = target.type === 'group' ? target.emails || [] : target.email ? [target.email] : [];
        if (!emails.length) return;
        setBusy(true); status.textContent = target.type === 'group' ? `Sharing with ${emails.length} group members…` : 'Sharing…';
        const response = await fetch(`/api/libraries/${library.id}/shares`, {
          method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({ emails }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) { setBusy(false); status.textContent = result.error || 'Share failed'; status.dataset.tone = 'error'; return; }
        setSaveState(`shared with ${target.label}`); dialog.close();
      };
      const renderTargets = (targets: ShareTarget[]) => {
        results.replaceChildren();
        if (!targets.length) { status.textContent = 'No registered users or groups found.'; return; }
        status.textContent = `${targets.length} ${targets.length === 1 ? 'match' : 'matches'}`;
        targets.forEach((target) => {
          const button = document.createElement('button'); button.type = 'button'; button.className = 'share-search-option'; button.setAttribute('role', 'option');
          const kind = document.createElement('span'); kind.className = 'share-search-kind'; kind.textContent = target.type === 'group' ? 'GROUP' : 'USER';
          const copy = document.createElement('span'); copy.className = 'share-search-copy';
          const label = document.createElement('strong'); label.textContent = target.label;
          const detail = document.createElement('small'); detail.textContent = target.type === 'group' ? `${target.memberCount || target.emails?.length || 0} members` : target.email || '';
          copy.append(label, detail); button.append(kind, copy); button.addEventListener('click', () => void submitTarget(target)); results.appendChild(button);
        });
      };
      const loadTargets = async () => {
        requestController?.abort(); requestController = new AbortController();
        status.dataset.tone = ''; status.textContent = 'Searching Musiki…';
        try {
          const response = await fetch(`/api/share-targets?q=${encodeURIComponent(input.value.trim())}`, { signal: requestController.signal });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || 'Could not search Musiki.');
          renderTargets(Array.isArray(result.targets) ? result.targets : []);
        } catch (error) {
          if ((error as Error)?.name === 'AbortError') return;
          results.replaceChildren(); status.dataset.tone = 'error'; status.textContent = error instanceof Error ? error.message : 'Could not search Musiki.';
        }
      };

      input.addEventListener('input', () => {
        manual.disabled = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim());
        window.clearTimeout(searchTimer); searchTimer = window.setTimeout(() => void loadTargets(), 180);
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault(); const email = input.value.trim().toLowerCase();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) void submitTarget({ id: `manual:${email}`, type: 'user', label: email, email });
      });
      cancel.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => { window.clearTimeout(searchTimer); requestController?.abort(); });
      window.requestAnimationFrame(() => { input.focus(); void loadTargets(); });
    };
    const manageSharing = async (library: LibraryNode) => {
      const response = await fetch(`/api/libraries/${library.id}/shares`); const result = await response.json().catch(() => ({}));
      if (!response.ok) { setSaveState(result.error || 'Could not read sharing', 'error'); return; }
      const dialog = dialogShell(`Sharing · ${library.name}`); const body = document.createElement('div'); body.className = 'dialog-sharing'; dialog.appendChild(body);
      const render = () => {
        body.replaceChildren(); const shares = result.shares || [];
        if (!shares.length) { const empty = document.createElement('p'); empty.textContent = 'This library is not shared yet.'; body.appendChild(empty); }
        shares.forEach((share:any) => {
          const row = document.createElement('div'); const email = document.createElement('span'); email.textContent = share.email;
          const revoke = document.createElement('button'); revoke.type = 'button'; revoke.textContent = 'Revoke'; revoke.className = 'danger quiet';
          revoke.addEventListener('click', async () => {
            revoke.disabled = true; const response = await fetch(`/api/libraries/${library.id}/shares?email=${encodeURIComponent(share.email)}`, { method: 'DELETE' });
            const revoked = await response.json().catch(() => ({}));
            if (!response.ok) { revoke.disabled = false; setSaveState(revoked.error || 'Could not revoke access', 'error'); return; }
            result.shares = shares.filter((item:any) => item.email !== share.email); render(); setSaveState(`access revoked for ${share.email}`);
          }); row.append(email, revoke); body.appendChild(row);
        });
        const add = document.createElement('button'); add.type = 'button'; add.className = 'primary'; add.textContent = 'Share with another user';
        add.addEventListener('click', () => { dialog.close(); void shareLibrary(library); }); body.appendChild(add);
      };
      render();
    };
    const scanLibraryFolder = async (library: LibraryNode) => {
      const dialog=dialogShell(`Scan folder · ${library.name}`); dialog.classList.add('folder-scan-dialog'); const body=document.createElement('div'); body.className='folder-scan';
      const status=document.createElement('p'); status.textContent='Scanning the associated Wasabi folder…'; body.appendChild(status); dialog.appendChild(body); setSaveState('scanning Wasabi folder…','saving');
      try {
        const response=await fetch(`/api/libraries/${library.id}/scan`,{cache:'no-store'}); const result=await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Folder scan failed');
        status.textContent=`${result.candidates.length} unfiled object${result.candidates.length === 1 ? '' : 's'} · ${result.inspected} inspected`;
        const prefix=document.createElement('code'); prefix.textContent=result.prefix; body.appendChild(prefix);
        const list=document.createElement('div'); list.className='folder-scan-list'; (result.candidates || []).slice(0,200).forEach((candidate:any) => { const row=document.createElement('div'); const name=document.createElement('span'); name.textContent=candidate.filename; const size=document.createElement('small'); size.textContent=`${Math.max(1,Math.round(candidate.sizeBytes/1024))} KB`; row.append(name,size); list.appendChild(row); }); body.appendChild(list);
        const footer=document.createElement('footer'); const cancel=document.createElement('button'); cancel.type='button'; cancel.textContent='Cancel'; cancel.addEventListener('click',() => dialog.close()); const importButton=document.createElement('button'); importButton.type='button'; importButton.className='primary'; importButton.textContent=`Import ${Math.min(200,result.candidates.length)}`; importButton.disabled=!result.candidates.length;
        importButton.addEventListener('click',async () => { importButton.disabled=true; importButton.textContent='Importing…'; setSaveState('importing Wasabi folder…','saving'); const importedResponse=await fetch(`/api/libraries/${library.id}/scan`,{method:'POST'}); const importedResult=await importedResponse.json().catch(() => ({})); if (!importedResponse.ok) { importButton.disabled=false; importButton.textContent='Try again'; status.textContent=importedResult.error || 'Folder import failed'; setSaveState(status.textContent,'error'); return; } (importedResult.imported || []).forEach((value:any) => { const row=rowFromCatalogReference(value); upsertRow(row); updateActivity(`folder-scan-${row.id}`,{state:'working',referenceId:row.id,message:`${row.filename} · linked from Wasabi; extracting`}); void followPipeline(row.id,`folder-scan-${row.id}`,row.filename); }); dialog.close(); setSaveState(`${importedResult.imported?.length || 0} Wasabi item${importedResult.imported?.length === 1 ? '' : 's'} imported`); });
        footer.append(cancel,importButton); body.appendChild(footer); setSaveState(`${result.candidates.length} unfiled Wasabi item${result.candidates.length === 1 ? '' : 's'} found`);
      } catch (error) { status.textContent=error instanceof Error ? error.message : 'Folder scan failed'; setSaveState(status.textContent,'error'); }
    };
    const bulkLinkLibraryFolder = async (library:LibraryNode) => {
      const dialog=dialogShell(`Bulk link · ${library.name}`);dialog.classList.add('folder-scan-dialog');const body=document.createElement('div');body.className='folder-scan bulk-link-folder';const status=document.createElement('p');status.textContent='Indexing this Wasabi subtree and comparing every nested item inside its own relative folder…';body.appendChild(status);dialog.appendChild(body);setSaveState('previewing recursive Wasabi links…','saving');
      try{
        const response=await fetch(`/api/libraries/${encodeURIComponent(library.id)}/bulk-link`,{cache:'no-store'});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Bulk-link preview failed.');
        status.textContent=`${Number(result.matches?.length||0)} safe matches · ${Number(result.ambiguous?.length||0)} ambiguous · ${Number(result.unmatched?.length||0)} unmatched · ${Number(result.alreadyLinked||0)} already linked`;
        const prefix=document.createElement('code');prefix.textContent=result.prefix;body.appendChild(prefix);
        const facts=document.createElement('div');facts.className='bulk-link-facts';[['Recursive items',result.total],['Need a file',result.eligible],['Objects inspected',result.objectsInspected],['Safe links',result.matches?.length||0]].forEach(([label,value])=>{const item=document.createElement('span');const strong=document.createElement('strong');strong.textContent=String(value);const small=document.createElement('small');small.textContent=String(label);item.append(strong,small);facts.appendChild(item);});body.appendChild(facts);
        if(result.truncated){const warning=document.createElement('p');warning.className='bulk-link-warning';warning.textContent='The subtree exceeded 100,000 supported objects. Refine the folder before linking.';body.appendChild(warning);}
        const list=document.createElement('div');list.className='folder-scan-list';(result.matches||[]).slice(0,200).forEach((match:any)=>{const row=document.createElement('div');const copy=document.createElement('span');copy.textContent=match.title;copy.title=match.title;const file=document.createElement('small');file.textContent=`${match.candidate.filename} · ${match.candidate.score}`;file.title=match.candidate.path;row.append(copy,file);list.appendChild(row);});body.appendChild(list);
        const footer=document.createElement('footer');const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();const linkButton=document.createElement('button');linkButton.type='button';linkButton.className='primary';linkButton.textContent=`Link ${result.matches?.length||0} existing objects`;linkButton.disabled=!result.matches?.length||Boolean(result.truncated);
        linkButton.onclick=async()=>{linkButton.disabled=true;cancel.disabled=true;const queue=[...(result.matches||[])];let cursor=0,linked=0,failed=0;const worker=async()=>{while(cursor<queue.length){const index=cursor++;const match=queue[index];status.textContent=`Linking ${index+1} / ${queue.length} · ${match.title}`;try{await linkWasabiCandidate(match.referenceId,match.candidate,{deferRender:true,follow:false});linked+=1;}catch{failed+=1;}}};await Promise.all(Array.from({length:Math.min(4,queue.length)},()=>worker()));refreshTable();renderTree(search.value);status.textContent=`${linked} linked${failed?` · ${failed} failed`:''} · ambiguous and unmatched items were unchanged`;setSaveState(`${linked} Wasabi objects linked recursively${failed?` · ${failed} failed`:''}`,failed?'error':'ready');cancel.disabled=false;cancel.textContent='Close';linkButton.textContent='Complete';};
        footer.append(cancel,linkButton);body.appendChild(footer);setSaveState(`${result.matches?.length||0} safe recursive Wasabi links ready to confirm`);
      }catch(error){status.textContent=error instanceof Error?error.message:'Bulk-link preview failed.';setSaveState(status.textContent,'error');}
    };
    const deleteLibrary = async (library: LibraryNode) => {
      const kind = library.parentId ? 'folder' : 'library';
      if (!await confirmAction(`Delete ${kind}`, `Delete “${library.name}” and its subfolders? References will remain in the catalog.`, `Delete ${kind}`)) return;
      const response = await fetch(`/api/libraries/${library.id}`, { method: 'DELETE' }); const result = await response.json().catch(() => ({}));
      if (!response.ok) { setSaveState(result.error || 'Delete failed', 'error'); return; }
      const removeIds = new Set<string>([library.id]); let changed = true;
      while (changed) { changed = false; payload.libraries.forEach((item) => { if (item.parentId && removeIds.has(item.parentId) && !removeIds.has(item.id)) { removeIds.add(item.id); changed = true; } }); }
      payload.libraries = payload.libraries.filter((item) => !removeIds.has(item.id)); payload.references.forEach((item) => { item.libraryIds = item.libraryIds.filter((id) => !removeIds.has(id)); });
      if (activeLibrary && removeIds.has(activeLibrary)) activeLibrary = null; renderTree(search.value); refreshTable(); setSaveState(`${kind} deleted`);
    };
    const exportLibrary = (library: LibraryNode) => {
      const branch = libraryBranchIds(library.id);
      const rows = isInboxLibraryId(library.id)
        ? payload.references.filter(isUnfiledReference)
        : payload.references.filter((reference) => reference.libraryIds.some((id) => branch.has(id)));
      if (!rows.length) { setSaveState('library has no references to export', 'error'); return; }
      const blob = new Blob([toBetterBibtex(rows)], { type: 'application/x-bibtex;charset=utf-8' });
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
      link.download = `${library.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'seshat-library'}.bib`;
      link.click(); window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      setSaveState(`${rows.length} references exported as Better BibTeX`);
    };
  const selectTreeContiguousRange = (targetId: string, event: MouseEvent) => {
    if (event.shiftKey && treeSelectionAnchor) {
      const elements = Array.from(tree.querySelectorAll<HTMLElement>('.tree-reference'));
      const anchorElement = elements.find(el => el.dataset.referenceId === treeSelectionAnchor);
      const clickedElement = elements.find(el => el.dataset.referenceId === targetId);
      if (anchorElement && clickedElement) {
        const anchorIndex = elements.indexOf(anchorElement);
        const referenceIndex = elements.indexOf(clickedElement);
        if (!event.metaKey && !event.ctrlKey) selectedReferences.clear();
        const start = Math.min(anchorIndex, referenceIndex);
        const end = Math.max(anchorIndex, referenceIndex);
        for (let i = start; i <= end; i++) {
          const id = elements[i].dataset.referenceId;
          if (id) selectedReferences.add(id);
        }
      } else {
        selectedReferences.clear(); selectedReferences.add(targetId);
        treeSelectionAnchor = targetId;
      }
    } else if (event.metaKey || event.ctrlKey) {
      if (selectedReferences.has(targetId)) selectedReferences.delete(targetId);
      else selectedReferences.add(targetId);
      treeSelectionAnchor = targetId;
    } else {
      selectedReferences.clear(); selectedReferences.add(targetId);
      treeSelectionAnchor = targetId;
    }
  };

  const appendReference = (reference:ReferenceRow, container:HTMLElement, contextLibraryId:string|null) => {
    const item = document.createElement('button'); item.type = 'button'; item.className = 'tree-reference'; item.title = plainInlineTitle(reference.title); item.dataset.referenceId = reference.id;
    item.classList.toggle('selected', selectedReferences.has(reference.id));
    item.draggable = reference.access !== 'viewer';
    const glyph=createTreeReferenceGlyph(reference);
    const title = document.createElement('span'); title.className='tree-reference-title'; setInlineTitle(title,reference.title); item.appendChild(glyph);
    const coloredKeyword = reference.keywords.find((keyword) => payload.keywordStyles[keyword]);
    if (coloredKeyword) { const dot = document.createElement('i'); dot.className = 'tree-keyword-dot'; dot.style.setProperty('--keyword-color',payload.keywordStyles[coloredKeyword]); dot.title = coloredKeyword; item.appendChild(dot); }
    if (isProcessingReference(reference)) {
      const spinner = document.createElement('i'); spinner.className = 'tree-spinner'; spinner.title = 'Processing…';
      item.classList.add('is-processing'); item.appendChild(spinner);
    }
    item.appendChild(title);
    if(reference.hasKokoroNarration||reference.hasChirpNarration){const provider=reference.hasKokoroNarration?'kokoro':'chirp';const play=document.createElement('span');play.className='tree-narration-play';play.textContent='▶';play.title=`Play rendered ${provider} narration`;play.setAttribute('aria-label',play.title);const activate=(event:Event)=>{event.preventDefault();event.stopPropagation();controller.openDocument(reference.id);window.setTimeout(()=>{const pod=root.querySelector<HTMLElement>(`.document-pod[data-reference-id="${CSS.escape(reference.id)}"]`);pod?.dispatchEvent(new CustomEvent('seshat:play-rendered',{detail:{provider}}));},60);};play.addEventListener('pointerdown',(event)=>event.stopPropagation());play.addEventListener('touchend',(event)=>event.stopPropagation(),{passive:true});play.addEventListener('click',activate);item.appendChild(play);}
    item.addEventListener('click', (event) => {
      if (event.detail > 1) return;
      selectTreeContiguousRange(reference.id, event);
      activeReference = reference.id; renderProperties(reference.id);
      syncTreeSelection();
      setSaveState(`${selectedReferences.size} selected`);
    });
      item.addEventListener('dblclick', (event) => controller.openDocument(reference.id, event.altKey));
      item.addEventListener('touchend', (event) => {
        if(event.changedTouches.length!==1)return;const touch=event.changedTouches[0];const now=Date.now();const previous=lastTreeTap;const isDouble=Boolean(previous&&previous.referenceId===reference.id&&now-previous.time<450&&Math.hypot(touch.clientX-previous.x,touch.clientY-previous.y)<28);
        if(isDouble){event.preventDefault();event.stopPropagation();lastTreeTap=null;controller.openDocument(reference.id);return;}
        lastTreeTap={referenceId:reference.id,time:now,x:touch.clientX,y:touch.clientY};
      }, { passive: false });
      item.addEventListener('contextmenu', (event) => {
        if (!selectedReferences.has(reference.id)) {
          selectedReferences.clear(); selectedReferences.add(reference.id); syncTreeSelection();
        }
        openContextMenu(event, referenceMenuItems(selectedIds(),contextLibraryId));
      });
      item.addEventListener('dragover', (event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault(); event.stopPropagation(); item.classList.add('associated-drop-target');
      });
      item.addEventListener('dragleave', () => item.classList.remove('associated-drop-target'));
      item.addEventListener('drop', (event) => {
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault(); event.stopPropagation(); item.classList.remove('associated-drop-target');
        const file = event.dataTransfer.files[0];
        if (file && reference.access === 'owner') void replaceAssociatedFile(reference.id, file);
      });
      let referenceLongPress: number | null = null;
      const clearReferenceLongPress = () => { if (referenceLongPress) window.clearTimeout(referenceLongPress); referenceLongPress = null; };
      item.addEventListener('pointerdown', (event) => {
        if (event.pointerType !== 'touch') return;
        clearReferenceLongPress();
        referenceLongPress = window.setTimeout(() => {
          if (!selectedReferences.has(reference.id)) {
            selectedReferences.clear(); selectedReferences.add(reference.id); syncTreeSelection();
          }
          openContextMenu(event, referenceMenuItems(selectedIds(),contextLibraryId));
        }, 560);
      });
      item.addEventListener('pointermove', clearReferenceLongPress);
      item.addEventListener('pointerup', clearReferenceLongPress);
      item.addEventListener('pointercancel', clearReferenceLongPress);
      item.addEventListener('dragstart', (event) => {
        if (!selectedReferences.has(reference.id)) { selectedReferences.clear(); selectedReferences.add(reference.id); syncTreeSelection(); }
        const openIds=[...selectedReferences]; setOpenDragData(event.dataTransfer,openIds);
        const moveIds = openIds.filter((id) => references.get(id)?.access !== 'viewer');
        if (moveIds.length) { event.dataTransfer?.setData(REFERENCE_MOVE_DRAG_MIME, JSON.stringify(moveIds)); event.dataTransfer?.setData(REFERENCE_SINGLE_DRAG_MIME, moveIds[0]); }
        setSaveState(`${openIds.length} selected`);
      });
      container.appendChild(item);
    };
    const appendLibrary = (library: LibraryNode, container: HTMLElement) => {
      const details = document.createElement('details'); details.open = !collapsedLibraries.has(library.id); details.className = 'tree-branch';
      const summary = document.createElement('summary'); summary.draggable = !library.id.startsWith('inbox:');
      const own = isInboxLibraryId(library.id)
        ? matched.filter(isUnfiledReference)
        : matched.filter((reference) => reference.libraryIds.includes(library.id));
      const libraryRow = document.createElement('div'); libraryRow.className = 'tree-library-row';
      const fold = document.createElement('button'); fold.type = 'button'; fold.className = 'tree-fold';
      fold.textContent = details.open ? '▾' : '▸'; fold.title = details.open ? 'Collapse' : 'Expand'; fold.setAttribute('aria-label', fold.title);
      fold.addEventListener('click', (event) => {
        event.preventDefault(); event.stopPropagation(); details.open = !details.open;
        if (details.open) collapsedLibraries.delete(library.id); else collapsedLibraries.add(library.id);
        window.localStorage.setItem(TREE_STATE_KEY, JSON.stringify([...collapsedLibraries]));
        fold.textContent = details.open ? '▾' : '▸'; fold.title = details.open ? 'Collapse' : 'Expand'; fold.setAttribute('aria-label', fold.title);
      });
      libraryRow.appendChild(fold);
      const recursiveIds = libraryBranchIds(library.id);
      const recursiveCount = isInboxLibraryId(library.id)
        ? own.length
        : matched.filter((reference) => reference.libraryIds.some((id) => recursiveIds.has(id))).length;
      libraryRow.appendChild(makeButton(library.name, own.length, library.id, recursiveCount, !library.parentId));
      const menuItems = () => {
        const items: Array<{ label: string; danger?: boolean; action: () => void | Promise<void> }> = [
          { label: 'Export as Better BibTeX (.bib)', action: () => exportLibrary(library) },
        ];
        if (library.access !== 'viewer' && !isInboxLibraryId(library.id)) items.unshift(
          { label: 'Bulk link Wasabi files recursively…', action: () => bulkLinkLibraryFolder(library) },
          { label: 'Scan folder for unfiled items', action: () => scanLibraryFolder(library) },
        );
        if (library.access !== 'viewer') items.unshift({ label: 'New folder inside', action: () => createFolder(library) });
        if (library.access !== 'viewer' && !library.id.startsWith('inbox:')) items.push(
          { label: `Rename ${library.parentId ? 'folder' : 'library'}…`, action: () => renameLibrary(library) },
          { label: 'Share with Musiki user…', action: () => shareLibrary(library) },
          { label: 'Manage sharing…', action: () => manageSharing(library) },
          { label: `Delete ${library.parentId ? 'folder' : 'library'}…`, danger: true, action: () => deleteLibrary(library) },
        );
        return items;
      };
      summary.addEventListener('contextmenu', (event) => openContextMenu(event, menuItems()));
      if (library.access !== 'viewer') {
        const actions = document.createElement('span'); actions.className = 'tree-library-actions';
        const more = document.createElement('button'); more.type = 'button'; more.textContent = '⋯'; more.title = 'Library and folder actions'; more.setAttribute('aria-label', `Actions for ${library.name}`);
        more.addEventListener('click', (event) => openContextMenu(event, menuItems()));
        let longPressTimer: number | null = null;
        const clearLongPress = () => { if (longPressTimer) window.clearTimeout(longPressTimer); longPressTimer = null; };
        summary.addEventListener('pointerdown', (event) => {
          if (event.pointerType !== 'touch') return;
          clearLongPress();
          longPressTimer = window.setTimeout(() => openContextMenu(event, menuItems()), 560);
        });
        summary.addEventListener('pointermove', clearLongPress);
        summary.addEventListener('pointerup', clearLongPress);
        summary.addEventListener('pointercancel', clearLongPress);
        actions.append(more); libraryRow.appendChild(actions);
      } else if (library.access === 'viewer') {
        const shared = document.createElement('span'); shared.className = 'tree-shared';
        shared.textContent = 'shared'; shared.title = library.sharedByEmail ? `Shared by ${library.sharedByEmail}` : 'Shared library';
        libraryRow.appendChild(shared);
        let longPressTimer: number | null = null;
        const clearLongPress = () => { if (longPressTimer) window.clearTimeout(longPressTimer); longPressTimer = null; };
        summary.addEventListener('pointerdown', (event) => {
          if (event.pointerType !== 'touch') return;
          clearLongPress(); longPressTimer = window.setTimeout(() => openContextMenu(event, menuItems()), 560);
        });
        summary.addEventListener('pointermove', clearLongPress);
        summary.addEventListener('pointerup', clearLongPress);
        summary.addEventListener('pointercancel', clearLongPress);
      }
      summary.appendChild(libraryRow); details.appendChild(summary);
      summary.addEventListener('dragstart', (event) => {
        if (library.access === 'viewer') { event.preventDefault(); return; }
        event.dataTransfer?.setData('application/x-seshat-library', library.id); event.stopPropagation();
      });
      summary.addEventListener('dragover', (event) => { event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect=event.altKey?'copy':'move';summary.classList.add('drop-target'); });
      summary.addEventListener('dragleave', () => summary.classList.remove('drop-target'));
      summary.addEventListener('drop', async (event) => {
        event.preventDefault(); summary.classList.remove('drop-target');
        const draggedLibrary = payload.libraries.find((item) => item.id === event.dataTransfer?.getData('application/x-seshat-library'));
        if (draggedLibrary) {
          try { await moveLibrary(draggedLibrary, library.id); setSaveState('library moved'); }
          catch (error) { setSaveState(error instanceof Error ? error.message : 'Move failed', 'error'); }
          return;
        }
        const referenceIds = dragReferenceIds(event);
        if (!referenceIds.length) return;
        try {
          await moveReferencesToCollection(referenceIds, library.id, event.altKey);
          if (event.altKey) setSaveState(referenceIds.length === 1 ? 'added to library' : `${referenceIds.length} references added to library`);
        } catch (error) { setSaveState(error instanceof Error ? error.message : 'Move failed', 'error'); }
      });
      const nested = document.createElement('div'); nested.className = 'tree-children';
      children(library.id).forEach((child) => appendLibrary(child, nested));
      const sortedReferences = own.sort(sortReferences);
      const visibleReferences = sortedReferences.slice(0, 100);
      const revealedReference = treeRevealReferenceId
        ? sortedReferences.find((reference) => reference.id === treeRevealReferenceId)
        : undefined;
      if (revealedReference && !visibleReferences.some((reference) => reference.id === revealedReference.id)) {
        visibleReferences.push(revealedReference);
      }
      visibleReferences.forEach((reference) => {
        const item = document.createElement('button'); item.type = 'button'; item.className = 'tree-reference'; item.title = plainInlineTitle(reference.title); item.dataset.referenceId = reference.id;
        item.classList.toggle('selected', selectedReferences.has(reference.id));
        item.draggable = reference.access !== 'viewer';
        const glyph=createTreeReferenceGlyph(reference);
        const title = document.createElement('span'); title.className='tree-reference-title'; setInlineTitle(title,reference.title); item.appendChild(glyph);
        const coloredKeyword = reference.keywords.find((keyword) => payload.keywordStyles[keyword]);
        if (coloredKeyword) { const dot = document.createElement('i'); dot.className = 'tree-keyword-dot'; dot.style.setProperty('--keyword-color',payload.keywordStyles[coloredKeyword]); dot.title = coloredKeyword; item.appendChild(dot); }
        if (isProcessingReference(reference)) {
          const spinner = document.createElement('i'); spinner.className = 'tree-spinner'; spinner.title = 'Processing…';
          item.classList.add('is-processing'); item.appendChild(spinner);
        }
        item.appendChild(title);
        if(reference.hasKokoroNarration||reference.hasChirpNarration){const provider=reference.hasKokoroNarration?'kokoro':'chirp';const play=document.createElement('span');play.className='tree-narration-play';play.textContent='▶';play.title=`Play rendered ${provider} narration`;play.setAttribute('aria-label',play.title);const activate=(event:Event)=>{event.preventDefault();event.stopPropagation();controller.openDocument(reference.id);window.setTimeout(()=>{const pod=root.querySelector<HTMLElement>(`.document-pod[data-reference-id="${CSS.escape(reference.id)}"]`);pod?.dispatchEvent(new CustomEvent('seshat:play-rendered',{detail:{provider}}));},60);};play.addEventListener('pointerdown',(event)=>event.stopPropagation());play.addEventListener('touchend',(event)=>event.stopPropagation(),{passive:true});play.addEventListener('click',activate);item.appendChild(play);}
        item.addEventListener('click', (event) => {
          if (event.detail > 1) return;
          selectTreeContiguousRange(reference.id, event);
          activeReference = reference.id; renderProperties(reference.id);
          syncTreeSelection();
          setSaveState(`${selectedReferences.size} selected`);
        });
        item.addEventListener('dblclick', (event) => controller.openDocument(reference.id, event.altKey));
        item.addEventListener('touchend', (event) => {
          if(event.changedTouches.length!==1)return;const touch=event.changedTouches[0];const now=Date.now();const previous=lastTreeTap;const isDouble=Boolean(previous&&previous.referenceId===reference.id&&now-previous.time<450&&Math.hypot(touch.clientX-previous.x,touch.clientY-previous.y)<28);
          if(isDouble){event.preventDefault();event.stopPropagation();lastTreeTap=null;controller.openDocument(reference.id);return;}
          lastTreeTap={referenceId:reference.id,time:now,x:touch.clientX,y:touch.clientY};
        }, { passive: false });
        item.addEventListener('contextmenu', (event) => {
          if (!selectedReferences.has(reference.id)) {
            selectedReferences.clear(); selectedReferences.add(reference.id); syncTreeSelection();
          }
          openContextMenu(event, referenceMenuItems(selectedIds(),library.id));
        });
        item.addEventListener('dragover', (event) => {
          if (!event.dataTransfer?.types.includes('Files')) return;
          event.preventDefault(); event.stopPropagation(); item.classList.add('associated-drop-target');
        });
        item.addEventListener('dragleave', () => item.classList.remove('associated-drop-target'));
        item.addEventListener('drop', (event) => {
          if (!event.dataTransfer?.files.length) return;
          event.preventDefault(); event.stopPropagation(); item.classList.remove('associated-drop-target');
          const file = event.dataTransfer.files[0];
          if (file && reference.access === 'owner') void replaceAssociatedFile(reference.id, file);
        });
        let referenceLongPress: number | null = null;
        const clearReferenceLongPress = () => { if (referenceLongPress) window.clearTimeout(referenceLongPress); referenceLongPress = null; };
        item.addEventListener('pointerdown', (event) => {
          if (event.pointerType !== 'touch') return;
          clearReferenceLongPress();
          referenceLongPress = window.setTimeout(() => {
            if (!selectedReferences.has(reference.id)) {
              selectedReferences.clear(); selectedReferences.add(reference.id); syncTreeSelection();
            }
            openContextMenu(event, referenceMenuItems(selectedIds(),library.id));
          }, 560);
        });
        item.addEventListener('pointermove', clearReferenceLongPress);
        item.addEventListener('pointerup', clearReferenceLongPress);
        item.addEventListener('pointercancel', clearReferenceLongPress);
        item.addEventListener('dragstart', (event) => {
          if (!selectedReferences.has(reference.id)) { selectedReferences.clear(); selectedReferences.add(reference.id); syncTreeSelection(); }
          const openIds=[...selectedReferences]; setOpenDragData(event.dataTransfer,openIds);
          const moveIds = openIds.filter((id) => references.get(id)?.access !== 'viewer');
          if (moveIds.length) { event.dataTransfer?.setData(REFERENCE_MOVE_DRAG_MIME, JSON.stringify(moveIds)); event.dataTransfer?.setData(REFERENCE_SINGLE_DRAG_MIME, moveIds[0]); }
          setSaveState(`${openIds.length} selected`);
        });
        nested.appendChild(item);
      });
      details.appendChild(nested); container.appendChild(details);
    };
    if (normalizedQuery) {
      const flatResults = document.createElement('section'); flatResults.className = 'tree-search-results';
      const resultStatus = document.createElement('header'); resultStatus.textContent = matched.length
        ? `${matched.length} matching item${matched.length === 1 ? '' : 's'}`
        : 'No matching items';
      flatResults.appendChild(resultStatus);
      const visibleResults = [...matched].sort(sortReferences).slice(0, 500);
      visibleResults.forEach((reference) => appendReference(reference, flatResults, null));
      if (matched.length > visibleResults.length) {
        const overflow = document.createElement('p'); overflow.textContent = `${matched.length - visibleResults.length} more · refine the search`; flatResults.appendChild(overflow);
      }
      tree.appendChild(flatResults);
      treeRevealReferenceId = null;
      return;
    }
    const recentlyReadCount=payload.references.filter((reference)=>lastReadTimestamp(reference.lastReadAt)>0).length;
    const appendRecentlyRead=()=>{const button=document.createElement('button');button.type='button';button.className='smart-folder-node virtual-folder-node recently-read-folder-node';button.classList.toggle('active',activeVirtualFolder==='recently-read');button.title=`Recently Read · ${recentlyReadCount} items · newest first`;
      const icon=document.createElement('span');icon.className='smart-folder-icon';icon.innerHTML='<svg viewBox="0 0 18 14" aria-hidden="true"><path d="M1.5 3.5h5l1.4-2h3.1l1.3 2h4.2v9H1.5z"/><circle cx="9" cy="8" r="2.7"/><path d="M9 6.4v1.8l1.3.8"/></svg>';
      const label=document.createElement('span');label.textContent='Recently Read';const total=document.createElement('b');total.textContent=String(recentlyReadCount);button.append(icon,label,total);button.addEventListener('click',()=>{activeLibrary=null;activeSmartFolder=null;activeVirtualFolder='recently-read';activeKeyword=null;refreshTable();renderTree(search.value);renderKeywordCloud();controller.openCatalog();});tree.appendChild(button);};
    let recentAppended=false;
    children().forEach((library) => {appendLibrary(library, tree);if(isInboxLibraryId(library.id)){appendRecentlyRead();recentAppended=true;}});
    if(!recentAppended)appendRecentlyRead();
    const smartSection=document.createElement('section');smartSection.className='smart-folder-section';
    const smartHeader=document.createElement('header');const smartTitle=document.createElement('span');smartTitle.textContent='Smart folders';
    const addSmart=document.createElement('button');addSmart.type='button';addSmart.textContent='＋';addSmart.title='New smart folder';addSmart.setAttribute('aria-label','New smart folder');addSmart.addEventListener('click',()=>openSmartFolderEditor());smartHeader.append(smartTitle,addSmart);smartSection.appendChild(smartHeader);
    [...payload.smartFolders].sort((left,right)=>alphabetical(left.name,right.name)).forEach((folder)=>{
      const count=matched.filter((reference)=>referenceMatchesSmartFolder(reference,folder.filters)).length;
      const button=document.createElement('button');button.type='button';button.className='smart-folder-node';button.classList.toggle('active',activeSmartFolder===folder.id);button.title=`${folder.name} · ${count} matching item${count===1?'':'s'}`;
      const icon=document.createElement('span');icon.className='smart-folder-icon';icon.innerHTML='<svg viewBox="0 0 18 14" aria-hidden="true"><path d="M1.5 3.5h5l1.4-2h3.1l1.3 2h4.2v9H1.5z"/><path d="M5 7h8M5 9.5h5"/></svg>';
      const label=document.createElement('span');label.textContent=folder.name;const total=document.createElement('b');total.textContent=String(count);button.append(icon,label,total);
      button.addEventListener('click',()=>{activeLibrary=null;activeVirtualFolder=null;activeSmartFolder=folder.id;refreshTable();renderTree(search.value);controller.openCatalog();});
      button.addEventListener('contextmenu',(event)=>openContextMenu(event,[{label:'Edit smart folder…',action:()=>openSmartFolderEditor(folder)},{label:'Delete smart folder…',danger:true,action:()=>deleteSmartFolder(folder)}]));
      smartSection.appendChild(button);
    });
    const duplicateState=duplicateSnapshot();
    const duplicateButton=document.createElement('button');duplicateButton.type='button';duplicateButton.className='smart-folder-node virtual-folder-node duplicate-folder-node';duplicateButton.classList.toggle('active',activeVirtualFolder==='duplicates');duplicateButton.title=`${duplicateState.groups.length} duplicate group${duplicateState.groups.length===1?'':'s'} · ${duplicateState.ids.size} items · matches ignore entry type`;
    const duplicateIcon=document.createElement('span');duplicateIcon.className='smart-folder-icon';duplicateIcon.innerHTML='<svg viewBox="0 0 18 14" aria-hidden="true"><path d="M1.5 3.5h5l1.4-2h3.1l1.3 2h4.2v9H1.5z"/><rect x="5" y="6" width="6" height="4"/><rect x="7" y="4.5" width="6" height="4"/></svg>';
    const duplicateLabel=document.createElement('span');duplicateLabel.textContent='Duplicated';const duplicateTotal=document.createElement('b');duplicateTotal.textContent=String(duplicateState.ids.size);duplicateButton.append(duplicateIcon,duplicateLabel,duplicateTotal);
    duplicateButton.addEventListener('click',()=>{activeLibrary=null;activeSmartFolder=null;activeVirtualFolder='duplicates';activeKeyword=null;refreshTable();renderTree(search.value);renderKeywordCloud();controller.openCatalog();});
    duplicateButton.addEventListener('contextmenu',(event)=>{const ids=selectedIds();openContextMenu(event,[{label:'Merge selected duplicate group…',disabled:duplicateGroupFor(ids).length<2,action:()=>openDuplicateMerge(ids)},{label:`Delete selected items and files${ids.length>1?` (${ids.length})`:''}…`,disabled:!ids.length,danger:true,action:()=>deleteDuplicateSelection(ids)}]);});
    smartSection.appendChild(duplicateButton);
    const auditState=inboxAuditState;
    const auditButton=document.createElement('button');auditButton.type='button';auditButton.className='smart-folder-node virtual-folder-node inbox-audit-folder-node';auditButton.classList.toggle('active',activeVirtualFolder==='inbox-audit');auditButton.title=`Inbox Audit · ${auditState.counts.possible} possible Zotero matches · ${auditState.counts.bibtex} legacy BibTeX · ${auditState.counts.uploads} uploads`;
    const auditIcon=document.createElement('span');auditIcon.className='smart-folder-icon';auditIcon.innerHTML='<svg viewBox="0 0 18 14" aria-hidden="true"><path d="M1.5 3.5h5l1.4-2h3.1l1.3 2h4.2v9H1.5z"/><circle cx="8" cy="7.5" r="2.3"/><path d="m9.7 9.2 2 2"/></svg>';
    const auditLabel=document.createElement('span');auditLabel.textContent='Inbox Audit';const auditTotal=document.createElement('b');auditTotal.textContent=String(auditState.counts.all);auditButton.append(auditIcon,auditLabel,auditTotal);
    const activateInboxAudit=(scope:typeof inboxAuditScope='all')=>{activeLibrary=null;activeSmartFolder=null;activeVirtualFolder='inbox-audit';activeKeyword=null;inboxAuditScope=scope;refreshTable();renderTree(search.value);renderKeywordCloud();controller.openCatalog();};
    auditButton.addEventListener('click',()=>activateInboxAudit('all'));
    auditButton.addEventListener('contextmenu',(event)=>openContextMenu(event,[
      {label:`All Inbox audit items (${auditState.counts.all})`,checked:inboxAuditScope==='all',action:()=>activateInboxAudit('all')},
      {label:`Possible Zotero matches (${auditState.counts.possible})`,checked:inboxAuditScope==='possible',action:()=>activateInboxAudit('possible')},
      {label:`Legacy BibTeX (${auditState.counts.bibtex})`,checked:inboxAuditScope==='bibtex',action:()=>activateInboxAudit('bibtex')},
      {label:`Manual uploads (${auditState.counts.uploads})`,checked:inboxAuditScope==='uploads',action:()=>activateInboxAudit('uploads')},
      {label:`Other local items (${auditState.counts.local})`,checked:inboxAuditScope==='local',action:()=>activateInboxAudit('local')},
    ]));
    smartSection.appendChild(auditButton);
    const orphanButton=document.createElement('button');orphanButton.type='button';orphanButton.className='smart-folder-node virtual-folder-node orphan-folder-node';orphanButton.title='Wasabi documents without an active item link · click to audit';
    const orphanIcon=document.createElement('span');orphanIcon.className='smart-folder-icon';orphanIcon.innerHTML='<svg viewBox="0 0 18 14" aria-hidden="true"><path d="M1.5 3.5h5l1.4-2h3.1l1.3 2h4.2v9H1.5z"/><path d="M6 7.2h6M7.2 9.4h3.6"/><circle cx="14.2" cy="10.7" r="2.1"/></svg>';
    const orphanLabel=document.createElement('span');orphanLabel.textContent='Orphans';const orphanTotal=document.createElement('b');orphanTotal.textContent=orphanCount===null?'…':String(orphanCount);orphanButton.append(orphanIcon,orphanLabel,orphanTotal);
    orphanButton.addEventListener('click',()=>void openWasabiOrphanDialog({title:'Orphan files',report:(message,kind)=>setSaveState(message,kind==='error'?'error':kind==='saving'?'saving':'ready')}));
    smartSection.appendChild(orphanButton);
    tree.appendChild(smartSection);
    treeRevealReferenceId = null;
  };
  window.addEventListener('seshat:wasabi-orphans-changed',((event:CustomEvent<{count?:number;scope?:string}>)=>{if(event.detail?.scope==='root')orphanCount=Math.max(0,Number(event.detail.count||0));else orphanCount=null;renderTree(search.value);}) as EventListener);

  const locateReference = (referenceId: string | null) => {
    if(!referenceId)return;
    const reference=references.get(referenceId);if(!reference)return;
    const targetId=(activeLibrary&&reference.libraryIds.includes(activeLibrary)?activeLibrary:undefined)||reference.libraryIds.find((id)=>payload.libraries.some((library)=>library.id===id))||(isUnfiledReference(reference)?payload.libraries.find((library)=>isInboxLibraryId(library.id))?.id:undefined);
    activeSmartFolder=null;activeVirtualFolder=null;activeLibrary=targetId||null;
    if(targetId){let current=payload.libraries.find((library)=>library.id===targetId);while(current){collapsedLibraries.delete(current.id);current=current.parentId?payload.libraries.find((library)=>library.id===current!.parentId):undefined;}window.localStorage.setItem(TREE_STATE_KEY,JSON.stringify([...collapsedLibraries]));}
    activeReference=referenceId;selectedReferences.clear();selectedReferences.add(referenceId);treeSelectionAnchor=referenceId;
    search.value='';catalogQuery='';
    const catalogFilter=root.querySelector<HTMLInputElement>('.catalog-filter-bar input');if(catalogFilter)catalogFilter.value='';
    treeRevealReferenceId=referenceId;renderTree('');refreshTable();controller.openCatalog();
    let attempts=0;
    const reveal=()=>{
      attempts+=1;
      const escaped=CSS.escape(referenceId);
      const row=tree.querySelector<HTMLElement>(`[data-reference-id="${escaped}"]`);
      row?.scrollIntoView({block:'center',behavior:attempts===1?'smooth':'auto'});row?.focus({preventScroll:true});
      if (catalogTable && catalogTable.scrollToId(referenceId)) return;
      if(attempts<12)window.requestAnimationFrame(reveal);
    };
    window.requestAnimationFrame(reveal);
    setSaveState(targetId?`located in ${payload.libraries.find((library)=>library.id===targetId)?.name||'collection'}`:'located in catalog');
  };

  const locateSelectedReference = () => locateReference([...selectedReferences][0]||activeReference);

  const navigateTreeReference = (direction: -1 | 1, origin: HTMLElement | null) => {
    const visible = [...tree.querySelectorAll<HTMLElement>('.tree-reference[data-reference-id]')]
      .filter((item) => item.getClientRects().length > 0);
    if (!visible.length) return;
    const focused = origin?.closest<HTMLElement>('.tree-reference[data-reference-id]');
    let index = focused ? visible.indexOf(focused) : -1;
    if (index < 0 && activeReference) index = visible.findIndex((item) => item.dataset.referenceId === activeReference);
    const nextIndex = index < 0
      ? (direction > 0 ? 0 : visible.length - 1)
      : Math.max(0, Math.min(visible.length - 1, index + direction));
    const next = visible[nextIndex]; const referenceId = next.dataset.referenceId;
    if (!referenceId) return;
    activeReference=referenceId;selectedReferences.clear();selectedReferences.add(referenceId);treeSelectionAnchor=referenceId;
    syncTreeSelection();renderProperties(referenceId);next.focus({preventScroll:true});next.scrollIntoView({block:'nearest'});
    setSaveState(`${nextIndex + 1} / ${visible.length} · ${references.get(referenceId)?.title || 'selected'}`);
  };

  tree.addEventListener('keydown',(event)=>{
    if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
    if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
    event.preventDefault();event.stopPropagation();
    navigateTreeReference(event.key==='ArrowDown'?1:-1,event.target as HTMLElement|null);
  });

  const upsertRow = (next: ReferenceRow) => {
    const current = references.get(next.id);
    if (current) { const hasOpenAlex=current.hasOpenAlex||next.hasOpenAlex,hasAnnotations=current.hasAnnotations||next.hasAnnotations;Object.assign(current,next,{hasOpenAlex,hasAnnotations}); }
    else { payload.references.unshift(next); references.set(next.id, next); }
    invalidateMetadataSuggestions();
    committed.set(next.id, { ...(references.get(next.id) as ReferenceRow) });
    refreshTable();
    renderTree(search.value);
  };

  window.addEventListener('seshat:annotations-changed',((event:CustomEvent<{referenceId?:string}>)=>{const referenceId=event.detail?.referenceId,row=referenceId?references.get(referenceId):undefined;if(!referenceId||!row)return;void fetch(`/api/library/${encodeURIComponent(referenceId)}/annotations`,{cache:'no-store'}).then(async(response)=>{if(!response.ok)return;const result=await response.json();row.hasAnnotations=Boolean(result.annotations?.length);renderTree(search.value);}).catch(()=>undefined);}) as EventListener);

  const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));
  const stageMessage: Record<string, string> = {
    extract: 'Extracting text and structure',
    scholarly: 'Resolving OpenAlex metadata and rebuilding scholarly links',
    identify: 'Identifying title, author and year',
    summarize: 'Preparing summary',
    relate: 'Relating document to the corpus',
  };

  const pipelineFollowers = new Map<string, Promise<void>>();
  const MAX_PIPELINE_FOLLOWERS = 3;
  const runPipelineFollower = async (referenceId: string, activityId: string, filename: string) => {
    setProcessing(referenceId, true);
    let previousReference = '';
    try {
      for (let attempt = 0; attempt < 90; attempt += 1) {
        const response = await fetch(`/api/library/${referenceId}/status`, { cache: 'no-store' });
        if (!response.ok) throw new Error('Could not read processing state.');
        const status = await response.json();
        const nextReference = JSON.stringify(status.reference || {});
        if (nextReference !== previousReference) {
          previousReference = nextReference;
          upsertRow(status.reference as ReferenceRow);
        }
        if (status.failed) {
          updateActivity(activityId, { state: 'error', message: `${filename} · ${status.failed}` });
          return;
        }
        if (status.ready) {
          updateActivity(activityId, { state: 'complete', message: `${status.reference.title} · ${activityId.startsWith('scholarly-')?'OpenAlex metadata and graph ready':'metadata and summary ready'}`, referenceId, mapReady: status.reference.hasStructure });
          return;
        }
        const active = status.pipeline.find((job:any) => job.status === 'running' || job.status === 'queued');
        updateActivity(activityId, { message: `${filename} · ${stageMessage[active?.stage] || 'Waiting for worker'}`, referenceId });
        await wait(8000);
      }
      updateActivity(activityId, { state: 'error', message: `${filename} · processing continues in background` });
    } finally {
      setProcessing(referenceId, false);
    }
  };
  const followPipeline = (referenceId: string, activityId: string, filename: string): Promise<void> => {
    const existing = pipelineFollowers.get(referenceId);
    if (existing) return existing;
    if (pipelineFollowers.size >= MAX_PIPELINE_FOLLOWERS) {
      updateActivity(activityId, { state: 'complete', referenceId, message: `${filename} · queued; processing continues in background` });
      return Promise.resolve();
    }
    const follower = runPipelineFollower(referenceId, activityId, filename).finally(() => pipelineFollowers.delete(referenceId));
    pipelineFollowers.set(referenceId, follower);
    return follower;
  };

  const replaceAssociatedFile = async (referenceId: string, file: File) => {
    const reference = references.get(referenceId);
    if (!reference || reference.access !== 'owner') { setSaveState('This reference is read-only', 'error'); return; }
    if (file.name.toLowerCase().endsWith('.bib')) { setSaveState('A .bib file cannot replace a document', 'error'); return; }
    const activityId = `replace-${referenceId}-${crypto.randomUUID()}`;
    updateActivity(activityId, { state: 'working', referenceId, message: `${reference.title} · replacing associated file with ${file.name}` });
    const form = new FormData(); form.set('file', file, file.name);
    try {
      const response = await fetch(`/api/library/${referenceId}/file`, { method: 'POST', body: form });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'File replacement failed.');
      const row = rowFromCatalogReference(result.reference); upsertRow(row);
      reviewWasabiReplacement(result,reference.title);
      updateActivity(activityId, { state: 'working', referenceId, message: `${reference.title} · extracting replacement text and structure` });
      void followPipeline(referenceId, activityId, file.name).catch((error) => {
        updateActivity(activityId, { state: 'error', message: `${reference.title} · ${error instanceof Error ? error.message : 'status unavailable'}` });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'File replacement failed';
      updateActivity(activityId, { state: 'error', referenceId, message: `${reference.title} · ${message}` });
      setSaveState(message, 'error');
    }
  };

  const ingestDocument = async (file: File) => {
    const activityId = `document-${crypto.randomUUID()}`;
    updateActivity(activityId, { state: 'working', message: `${file.name} · uploading` });
    const form = new FormData(); form.set('file', file, file.name);
    if (activeLibrary) form.set('libraryId', activeLibrary);
    try {
      const response = await fetch('/api/intake/documents', { method: 'POST', body: form });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Upload failed.');
      const row = rowFromCatalogReference(result.reference);
      upsertRow(row);
      updateActivity(activityId, { message: `${file.name} · ${result.duplicate ? 'already catalogued' : 'Extracting text and structure'}`, referenceId: row.id });
      void followPipeline(row.id, activityId, file.name).catch((error) => {
        updateActivity(activityId, { state: 'error', message: `${file.name} · ${error instanceof Error ? error.message : 'status unavailable'}` });
      });
    } catch (error) {
      updateActivity(activityId, { state: 'error', message: `${file.name} · ${error instanceof Error ? error.message : 'upload failed'}` });
    }
  };

  const inspectBibliography = async (files: File[]) => {
    const activityId = `bibliography-${crypto.randomUUID()}`;
    updateActivity(activityId, { state: 'working', message: `${files.length} bibliography file${files.length === 1 ? '' : 's'} · parsing` });
    setSaveState('processing BibTeX…', 'saving');
    const form = new FormData(); files.forEach((file) => form.append('files', file, file.name));
    try {
      const response = await fetch('/api/bibliography/parse', { method: 'POST', body: form });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not parse bibliography.');
      bibliographyFiles.set(activityId, files);
      window.sessionStorage.setItem(`seshat.bibliography.${activityId}`, JSON.stringify(result));
      controller.openBibliography(activityId, files.length === 1 ? files[0].name : 'Bibliography import');
      updateActivity(activityId, { state: 'complete', message: `${result.entries.length} references parsed · opened as pod` });
      setSaveState(`${result.entries.length} references ready`);
      window.setTimeout(() => setSaveState('ready'), 1800);
    } catch (error) {
      updateActivity(activityId, { state: 'error', message: error instanceof Error ? error.message : 'Bibliography parse failed' });
      setSaveState(error instanceof Error ? error.message : 'Bibliography parse failed', 'error');
    }
  };

  window.addEventListener('seshat:workspace-drop', (event) => {
    const detail = (event as CustomEvent<{ files: File[]; rejected: number }>).detail;
    const bibliographies = detail.files.filter((file) => file.name.toLowerCase().endsWith('.bib'));
    const documents = detail.files.filter((file) => !file.name.toLowerCase().endsWith('.bib'));
    if (detail.rejected) updateActivity(`rejected-${Date.now()}`, { state: 'error', message: `${detail.rejected} unsupported file${detail.rejected === 1 ? '' : 's'} omitted` });
    if (bibliographies.length) void inspectBibliography(bibliographies);
    void (async () => {
      for (const file of documents) await ingestDocument(file);
    })();
  });

  const openQuickfinder = () => {
    quickfinder?.remove();
    const overlay=document.createElement('div'); overlay.className='quickfinder-overlay'; quickfinder=overlay;
    const box=document.createElement('section'); box.className='quickfinder'; box.setAttribute('role','dialog'); box.setAttribute('aria-label','Quick finder');
    const prompt=document.createElement('div'); prompt.className='quickfinder-prompt'; const marker=document.createElement('b'); marker.textContent='›'; const input=document.createElement('input'); input.type='search'; input.autocomplete='off'; input.spellcheck=false; input.placeholder='Search items · prefix . for hybrid corpus search'; prompt.append(marker,input);
    const mode=document.createElement('div'); mode.className='quickfinder-mode'; const modeName=document.createElement('strong'); const modeHint=document.createElement('span'); mode.append(modeName,modeHint);
    const results=document.createElement('div'); results.className='quickfinder-results'; box.append(prompt,mode,results); overlay.appendChild(box); root.appendChild(overlay);
    type FinderResult={title:string;meta:string;snippet?:string;action:()=>void}; let found:FinderResult[]=[]; let selected=0; let timer=0; let request:AbortController|null=null;
    const close=() => { request?.abort(); window.clearTimeout(timer); overlay.remove(); if (quickfinder === overlay) quickfinder=null; };
    const draw=() => { results.replaceChildren(); if (!found.length) { const empty=document.createElement('p'); empty.className='quickfinder-empty'; empty.textContent=input.value.startsWith('.') ? 'No indexed evidence found.' : 'No matching items.'; results.appendChild(empty); return; } selected=Math.max(0,Math.min(selected,found.length-1)); found.forEach((item,index) => { const button=document.createElement('button'); button.type='button'; button.className='quickfinder-result'; button.classList.toggle('active',index === selected); const copy=document.createElement('span'); const title=document.createElement('strong'); setInlineTitle(title,item.title); const meta=document.createElement('small'); meta.textContent=item.meta; copy.append(title,meta); if (item.snippet) { const snippet=document.createElement('p'); snippet.textContent=item.snippet; copy.appendChild(snippet); } const indexLabel=document.createElement('i'); indexLabel.textContent=String(index+1).padStart(2,'0'); button.append(indexLabel,copy); button.addEventListener('mouseenter',() => { if (selected === index) return; selected=index; results.querySelectorAll('.quickfinder-result').forEach((row,rowIndex) => row.classList.toggle('active',rowIndex === selected)); }); button.addEventListener('click',() => {close();item.action();}); results.appendChild(button); }); results.querySelector('.active')?.scrollIntoView({block:'nearest'}); };
    const itemSearch=(query:string) => { modeName.textContent='ITEMS'; modeHint.textContent='Enter open · . corpus'; const needle=normalize(query); found=payload.references.map((reference) => { const haystack=normalize([reference.title,reference.contributorsDisplay,reference.citeKey,reference.tags,...reference.keywords].join(' ')); const index=needle ? haystack.indexOf(needle) : 0; let cursor=0; let gaps=0; if (needle && index < 0) { for (const character of needle) { const next=haystack.indexOf(character,cursor); if (next < 0) return null; gaps+=next-cursor; cursor=next+1; } } return { reference,score:index >= 0 ? index : 1000+gaps }; }).filter((value):value is {reference:ReferenceRow;score:number} => Boolean(value)).sort((left,right) => left.score-right.score || left.reference.title.localeCompare(right.reference.title)).slice(0,18).map(({reference}) => ({ title:reference.title,meta:`@${reference.citeKey} · ${reference.contributorsDisplay || reference.fileType}`,action:() => controller.openDocument(reference.id) })); selected=0;draw(); };
    const corpusSearch=async (query:string) => { modeName.textContent='CORPUS · HYBRID'; modeHint.textContent='lexical + semantic + graph'; if (query.length < 2) { found=[];draw();return; } request?.abort(); request=new AbortController(); modeHint.textContent='searching lexical + semantic + graph…'; try { const response=await fetch(`/api/search/corpus?${new URLSearchParams({q:query,mode:'hybrid'})}`,{signal:request.signal}); const data=await response.json(); if (!response.ok) throw new Error(data.error || 'Search failed'); found=(data.items || []).slice(0,24).map((item:any) => ({ title:item.title,meta:[item.locator || item.section || `@${item.citeKey}`,...(item.channels || [])].filter(Boolean).join(' · '),snippet:String(item.snippet || '').replaceAll('‹','').replaceAll('›',''),action:() => { controller.openDocument(item.referenceId); if (item.page) navigatePdfToPage(item.referenceId,item.page); } })); selected=0; modeHint.textContent=`${found.length} fragments · lexical + semantic + graph`;draw(); } catch (error) { if ((error as Error).name === 'AbortError') return; found=[];modeHint.textContent=error instanceof Error ? error.message : 'Search failed';draw(); } };
    const update=() => { const value=input.value; window.clearTimeout(timer); if (value.startsWith('.')) timer=window.setTimeout(() => void corpusSearch(value.slice(1).trim()),180); else {request?.abort();itemSearch(value);} };
    input.addEventListener('input',update); input.addEventListener('keydown',(event) => { event.stopPropagation(); if (event.key === 'Escape') {event.preventDefault();close();return;} if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {event.preventDefault();selected=(selected+(event.key === 'ArrowDown' ? 1 : -1)+Math.max(1,found.length))%Math.max(1,found.length);draw();return;} if (event.key === 'Enter' && found[selected]) {event.preventDefault();const action=found[selected].action;close();action();} });
    overlay.addEventListener('pointerdown',(event) => {if (event.target === overlay) close();}); itemSearch(''); window.requestAnimationFrame(() => input.focus());
  };

  const openHelp = () => {
    const dialog = dialogShell('Seshat help'); dialog.classList.add('workspace-help-dialog'); const body = document.createElement('div'); body.className = 'workspace-help';
    const addSection = (title: string, lines: string[]) => { const section = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = title; const list = document.createElement('ol'); lines.forEach((line) => { const item = document.createElement('li'); item.textContent = line; list.appendChild(item); }); section.append(heading,list); body.appendChild(section); };
    const addShortcutTable=(rows:Array<[string,string]>)=>{const section=document.createElement('section');section.className='help-shortcuts';const heading=document.createElement('h3');heading.textContent='Shortcuts';const table=document.createElement('table');table.className='help-shortcut-table';const tbody=document.createElement('tbody');rows.forEach(([shortcut,action])=>{const row=document.createElement('tr');const key=document.createElement('th');key.scope='row';key.textContent=shortcut;const description=document.createElement('td');description.textContent=action;row.append(key,description);tbody.appendChild(row);});table.appendChild(tbody);section.append(heading,table);body.appendChild(section);};
    addSection('First steps',['Drop PDF, EPUB, DOCX, TXT or BIB files anywhere in the workspace.','Review a BIB preview, then create its collection tree and link existing Wasabi files.','Select an item to inspect properties; changing Entry type immediately selects its standard BibLaTeX fields.','Right-click a Catalog column header to show fields by group or change the sticky Title / Persons columns.','Double-click an item to read. Use Read for speech; Shift-click or long-press it to choose browser/Microsoft or Kokoro voices.','Rendered narrations have a blue ▶ in the collection sidebar and a ▶ OGG control in the document toolbar.','While speech is active, press M to save a durable reading mark.','Use GRAPH in an item toolbar for that document; use Knowledge Graph in the main bar for all references or one collection.','The Keywords cloud combines BibTeX keywords with Zotero tags; a # marks tag-only entries. Drag its upper edge to resize it.']);
    addShortcutTable([['R','Read, pause or resume'],['Shift R','Choose reader voice and engine'],['Shift C','Toggle Activity / OpenAlex console'],['W','Search Wasabi candidates for selected items'],['Shift W','Link the first Wasabi match automatically'],['⌘ ;','Open Dashboard'],['⌘ Backspace','Delete selected items'],['Alt','Reveal the open item in Sidebar and Catalog'],['Alt L','Locate selected item in its collection'],['Sidebar ↑ / ↓','Previous / next visible item'],['g c','Search Wasabi candidate'],['⌘ \\','Toggle collection sidebar'],['⌘ ⇧ \\','Reading / analysis view'],['Ctrl ↑ / ↓','Unfold / fold current collection'],['Ctrl Shift ↑ / ↓','Fold / unfold all collections'],['y a / y b','Copy APA / BibTeX'],['Reader ← / →','Previous / next'],['Reader 0 / G','Beginning / end'],['PDF 1 / g / b','Fit page or spread / grid / book']]);
    const bibliographyTypes=document.createElement('details');bibliographyTypes.className='help-bibliography-types';const bibliographySummary=document.createElement('summary');bibliographySummary.textContent='BibLaTeX entry types';const bibliographyIntro=document.createElement('p');bibliographyIntro.textContent='Type is controlled across Catalog and Item properties. Standard BibTeX types are supplemented by BibLaTeX/Biber media types and two explicit Seshat conventions.';const bibliographyList=document.createElement('div');BIBLATEX_ENTRY_TYPE_OPTIONS.forEach((entryType)=>{const row=document.createElement('div');const name=document.createElement('code');name.textContent=`@${entryType.value}`;const description=document.createElement('span');description.textContent=entryType.description;const target=document.createElement('small');target.textContent=entryType.value===entryType.biblatex?entryType.family:`exports @${entryType.biblatex}`;row.append(name,description,target);bibliographyList.appendChild(row);});bibliographyTypes.append(bibliographySummary,bibliographyIntro,bibliographyList);body.appendChild(bibliographyTypes);
    const technology = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = 'Applied technologies'; technology.appendChild(heading);
    const rows: Array<[string,string,string]> = [['Wasabi object storage','stable','Production-ready'],['Docling document extraction','stable','Production-ready'],['RapidOCR · ONNX Runtime','beta','Integrated, under broader validation'],['PostgreSQL catalog','stable','Production-ready'],['Qdrant semantic retrieval','beta','Integrated, under broader validation'],['Kokoro local TTS','beta','Local browser inference with Web Speech fallback'],['Knowledge graph','experimental','Active exploration'],['AI agent','planned','Planned capability']];
    rows.forEach(([name,state,title]) => { const row = document.createElement('div'); row.className = 'technology-row'; const led = document.createElement('i'); led.dataset.state = state; led.title = title; const label = document.createElement('span'); label.textContent = name; const status = document.createElement('small'); status.textContent = state; row.append(led,label,status); technology.appendChild(row); }); body.appendChild(technology); dialog.appendChild(body);
  };

  document.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    const editing = target?.matches('input, textarea, select, [contenteditable="true"]')
      || Boolean(target?.closest('.handsontableInputHolder, .htEditor, [role="dialog"]'));
    if(event.key==='Alt'){altLocateArmed=!editing&&!event.repeat;return;}
    if(event.altKey)altLocateArmed=false;
    if (!editing && event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey && (event.code === 'Semicolon' || event.key === ';')) { event.preventDefault(); window.location.assign('/dashboard'); return; }
    if (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && event.key === '?') { event.preventDefault(); openQuickfinder(); return; }
    if (!editing && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.key.toLowerCase()==='l') { event.preventDefault(); locateSelectedReference(); return; }
    if (!editing && event.ctrlKey && !event.metaKey && !event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const all=event.shiftKey;const collapse=all?event.key==='ArrowUp':event.key==='ArrowDown';
      if(all){collapsedLibraries.clear();if(collapse)payload.libraries.forEach((library)=>collapsedLibraries.add(library.id));}
      else if(activeLibrary){if(collapse)collapsedLibraries.add(activeLibrary);else collapsedLibraries.delete(activeLibrary);}
      else{setSaveState('select a collection first','error');return;}
      window.localStorage.setItem(TREE_STATE_KEY,JSON.stringify([...collapsedLibraries]));renderTree(search.value);
      setSaveState(all?(collapse?'all collections folded':'all collections unfolded'):(collapse?'current collection folded':'current collection unfolded'));
      return;
    }
    if (!editing && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (shortcutPrefix) {
        const chord=`${shortcutPrefix}${event.key.toLowerCase()}`; shortcutPrefix=''; window.clearTimeout(shortcutPrefixTimer);
        if (chord === 'gc') { const id=[...selectedReferences][0] || activeReference; if (id) { event.preventDefault(); void searchForCandidate(id); } return; }
        if (chord === 'ya' || chord === 'yb') { event.preventDefault(); const ids=selectedReferences.size ? [...selectedReferences] : activeReference ? [activeReference] : []; copyReferences(ids,chord === 'ya' ? 'apa' : 'bibtex'); return; }
        return;
      }
      if (event.key === 'y') {
        event.preventDefault(); shortcutPrefix='y'; window.clearTimeout(shortcutPrefixTimer); setSaveState('y (copy: a=APA, b=BibTeX) …');
        shortcutPrefixTimer=window.setTimeout(() => { shortcutPrefix=''; setSaveState('ready'); },1200); return;
      }
      if (event.key.toLowerCase() === 'r') {
        const activePanelId=api.activePanel?.id;
        const activePod=activePanelId
          ? root.querySelector<HTMLElement>(`.document-pod[data-panel-id="${CSS.escape(activePanelId)}"]`)
          : null;
        const referencePod=activeReference
          ? root.querySelector<HTMLElement>(`.document-pod[data-reference-id="${CSS.escape(activeReference)}"]`)
          : null;
        const readButton=(activePod || referencePod || root.querySelector<HTMLElement>('.document-pod'))
          ?.querySelector<HTMLButtonElement>('.read-aloud-button');
        if (!readButton) { setSaveState('open an item before using Read','error'); return; }
        event.preventDefault();
        readButton.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:event.shiftKey}));
        return;
      }
      if (event.key.toLowerCase() === 'a') {
        event.preventDefault();
        if (activeReference) {
          const panelId = `tool-annotation-${activeReference}`;
          const existing = api.getPanel(panelId);
          if (existing && api.activePanel === existing) {
            existing.api.close();
          } else {
            controller.openTool('annotation', activeReference);
          }
        } else {
          setSaveState('select an item before toggling annotations', 'error');
        }
        return;
      }
      if (event.key.toLowerCase() === 'b') {
        event.preventDefault();
        const activePanelId=api.activePanel?.id;
        const activePod=activePanelId
          ? root.querySelector<HTMLElement>(`.document-pod[data-panel-id="${CSS.escape(activePanelId)}"]`)
          : root.querySelector<HTMLElement>('.document-pod');
        activePod?.dispatchEvent(new CustomEvent('seshat:pdf-request-mode', { detail: { mode: 'book' } }));
        return;
      }
      if (event.key === 'g') {
        event.preventDefault();
        const activePanelId=api.activePanel?.id;
        const activePod=activePanelId
          ? root.querySelector<HTMLElement>(`.document-pod[data-panel-id="${CSS.escape(activePanelId)}"]`)
          : null;
        if (activePod?.querySelector('.seshat-pdf-pages')) {
          const isGrid = Boolean(activePod.querySelector('.mosaic-page-view'));
          activePod.dispatchEvent(new CustomEvent('seshat:pdf-request-mode', { detail: { mode: isGrid ? 'page' : 'grid' } }));
        } else {
          const existing = api.getPanel('tool-knowledge-graph') || api.getPanel('tool-graph');
          if (existing && api.activePanel === existing) existing.api.close();
          else controller.openTool('graph', null);
        }
        return;
      }
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        const activePanelId=api.activePanel?.id;
        const activePod=activePanelId
          ? root.querySelector<HTMLElement>(`.document-pod[data-panel-id="${CSS.escape(activePanelId)}"]`)
          : root.querySelector<HTMLElement>('.document-pod');
        if (activePod) {
          activePod.dispatchEvent(new CustomEvent('seshat:reader-search-open'));
        } else {
          openQuickfinder();
        }
        return;
      }
      if (event.key.toLowerCase() === 'm') {
        event.preventDefault();
        const activePanelId=api.activePanel?.id;
        const activePod=activePanelId
          ? root.querySelector<HTMLElement>(`.document-pod[data-panel-id="${CSS.escape(activePanelId)}"]`)
          : root.querySelector<HTMLElement>('.document-pod');
        if (activePod) {
          const commentBtn = activePod.querySelector<HTMLButtonElement>('.annotation-comment');
          if (commentBtn) commentBtn.click();
          else if (activeReference) controller.openTool('annotation', activeReference);
        }
        return;
      }
      if (event.key.toLowerCase() === 'u') {
        event.preventDefault();
        if (activeReference) {
          const panelId = `structure-${activeReference}`;
          const existing = api.getPanel(panelId);
          if (existing && api.activePanel === existing) existing.api.close();
          else controller.openDerivative(activeReference, 'structure');
        }
        return;
      }
      if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        const suffix = activeReference || 'global';
        const panelId = `tool-analysis-${suffix}`;
        const existing = api.getPanel(panelId) || api.getPanel('tool-analysis-global');
        if (existing && api.activePanel === existing) existing.api.close();
        else controller.openTool('analysis', activeReference || undefined);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        if (activeReference) navigatePdfToPage(activeReference, 1);
        return;
      }
      if (event.key === 'G') {
        event.preventDefault();
        if (activeReference) {
          const pod = root.querySelector<HTMLElement>(`.document-pod[data-reference-id="${CSS.escape(activeReference)}"]`);
          const pages = pod?.querySelectorAll('.seshat-pdf-page');
          if (pages?.length) navigatePdfToPage(activeReference, pages.length);
        }
        return;
      }
      if (event.key.toLowerCase() === 'w') {
        if(event.repeat)return;
        event.preventDefault();
        if (event.shiftKey) {
          const ids=selectedReferences.size?[...selectedReferences]:activeReference?[activeReference]:[];
          void searchWasabiForSelection(ids, true);
        } else {
          toggleWorkspaces();
        }
        return;
      }
    }
    if (event.metaKey && event.shiftKey && !event.altKey && !event.ctrlKey && (event.code === 'Backslash' || event.key === '\\' || event.key === '|')) {
      if (editing) return;
      event.preventDefault();
      if (api.hasMaximizedGroup()) { api.exitMaximizedGroup(); if (activeReference) root.classList.add('properties-open'); }
      else {
        root.classList.remove('properties-open');
        const documentPanel = api.getPanel('document-preview');
        const panel = documentPanel || api.activePanel;
        if (documentPanel) documentPanel.api.setActive();
        if (panel) api.maximizeGroup(panel);
      }
      window.dispatchEvent(new Event('resize'));
      return;
    }
    if (event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey && event.key === 'Backspace') {
      if (editing) return;
      const ids = (selectedReferences.size ? [...selectedReferences] : activeReference ? [activeReference] : [])
        .filter((id) => references.get(id)?.access !== 'viewer');
      if (!ids.length) return;
      event.preventDefault();
      void deleteReferences(ids);
      return;
    }
  });
  document.addEventListener('keyup',(event)=>{
    if(event.key!=='Alt')return;
    const shouldLocate=altLocateArmed;altLocateArmed=false;
    const target=event.target as HTMLElement|null;
    const editing=target?.matches('input, textarea, select, [contenteditable="true"]')||Boolean(target?.closest('.handsontableInputHolder, .htEditor, [role="dialog"]'));
    if(!shouldLocate||editing)return;
    const activePanelId=api.activePanel?.id;
    const focusedReferenceId=activePanelId
      ? root.querySelector<HTMLElement>(`.document-pod[data-panel-id="${CSS.escape(activePanelId)}"]`)?.dataset.referenceId
      : undefined;
    event.preventDefault();locateReference(focusedReferenceId||activeReference||[...selectedReferences][0]||null);
  });
  window.addEventListener('blur',()=>{altLocateArmed=false;});

  const setActivityConsoleOpen=(open:boolean) => {
    consoleRoot.hidden=!open; consoleDrawer.hidden=!open;
    consoleToggle.setAttribute('aria-expanded',String(open));
    consoleHeaderToggle?.setAttribute('aria-expanded',String(open));
    consoleHeaderToggle?.classList.toggle('is-active',open);
    if(open)window.requestAnimationFrame(()=>{consoleDrawer.scrollTop=consoleDrawer.scrollHeight;});
  };
  const toggleActivityConsole=() => setActivityConsoleOpen(consoleRoot.hidden);
  setActivityConsoleOpen(false);
  consoleToggle.addEventListener('click',toggleActivityConsole);
  consoleHeaderToggle?.addEventListener('click',toggleActivityConsole);
  consoleClear?.addEventListener('click',()=>{activities.splice(0,activities.length);renderActivities();});
  window.addEventListener('keydown',(event)=>{const target=event.target instanceof HTMLElement?event.target:null;const editing=target?.matches('input, textarea, select, [contenteditable="true"]')||Boolean(target?.closest('.handsontableInputHolder, .htEditor, [role="dialog"]'));if(!editing&&event.shiftKey&&!event.metaKey&&!event.ctrlKey&&!event.altKey&&event.code==='KeyC'){event.preventDefault();toggleActivityConsole();}});
  const clampConsoleHeight=(value:number)=>Math.max(110,Math.min(Math.round(value),Math.round(window.innerHeight*.82)));
  const setConsoleHeight=(value:number,persist=true)=>{const height=clampConsoleHeight(value);consoleDrawer.style.height=`${height}px`;consoleResizeHandle?.setAttribute('aria-valuenow',String(height));if(persist)window.localStorage.setItem(CONSOLE_HEIGHT_KEY,String(height));};
  if(consoleResizeHandle){
    setConsoleHeight(Number(window.localStorage.getItem(CONSOLE_HEIGHT_KEY))||Math.min(420,window.innerHeight*.52),false);
    consoleResizeHandle.addEventListener('pointerdown',(event)=>{event.preventDefault();const startY=event.clientY,startHeight=consoleDrawer.getBoundingClientRect().height;consoleResizeHandle.setPointerCapture(event.pointerId);root.classList.add('resizing-console');const move=(moveEvent:PointerEvent)=>setConsoleHeight(startHeight+startY-moveEvent.clientY);const stop=(stopEvent:PointerEvent)=>{root.classList.remove('resizing-console');consoleResizeHandle.releasePointerCapture(stopEvent.pointerId);consoleResizeHandle.removeEventListener('pointermove',move);consoleResizeHandle.removeEventListener('pointerup',stop);consoleResizeHandle.removeEventListener('pointercancel',stop);};consoleResizeHandle.addEventListener('pointermove',move);consoleResizeHandle.addEventListener('pointerup',stop);consoleResizeHandle.addEventListener('pointercancel',stop);});
    consoleResizeHandle.addEventListener('keydown',(event)=>{if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;event.preventDefault();setConsoleHeight(consoleDrawer.getBoundingClientRect().height+(event.key==='ArrowUp'?24:-24));});
    window.addEventListener('resize',()=>setConsoleHeight(consoleDrawer.getBoundingClientRect().height,false));
  }

  const clampKeywordPodHeight=(value:number)=>Math.max(96,Math.min(Math.round(value),Math.max(96,Math.round((root.querySelector<HTMLElement>('.workspace-sidebar')?.clientHeight||420)*.72))));
  const setKeywordPodHeight=(value:number,persist=true)=>{if(!keywordPod)return;const height=clampKeywordPodHeight(value);keywordPod.style.setProperty('--keyword-pod-height',`${height}px`);keywordPodResizer?.setAttribute('aria-valuenow',String(height));if(persist)window.localStorage.setItem(KEYWORD_POD_HEIGHT_KEY,String(height));};
  if(keywordPod&&keywordPodResizer){
    setKeywordPodHeight(Number(window.localStorage.getItem(KEYWORD_POD_HEIGHT_KEY))||210,false);
    keywordPodResizer.addEventListener('pointerdown',(event)=>{if(!keywordPod.open)return;event.preventDefault();keywordPodResizer.setPointerCapture(event.pointerId);root.classList.add('resizing-keywords');const bottom=keywordPod.getBoundingClientRect().bottom;const move=(moveEvent:PointerEvent)=>setKeywordPodHeight(bottom-moveEvent.clientY);const stop=(stopEvent:PointerEvent)=>{root.classList.remove('resizing-keywords');keywordPodResizer.releasePointerCapture(stopEvent.pointerId);keywordPodResizer.removeEventListener('pointermove',move);keywordPodResizer.removeEventListener('pointerup',stop);keywordPodResizer.removeEventListener('pointercancel',stop);};keywordPodResizer.addEventListener('pointermove',move);keywordPodResizer.addEventListener('pointerup',stop);keywordPodResizer.addEventListener('pointercancel',stop);});
    keywordPodResizer.addEventListener('keydown',(event)=>{if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;event.preventDefault();setKeywordPodHeight(keywordPod.getBoundingClientRect().height+(event.key==='ArrowUp'?16:-16));});
    window.addEventListener('resize',()=>setKeywordPodHeight(keywordPod.getBoundingClientRect().height,false));
  }

  let treeSearchTimer=0;
  search.addEventListener('input', () => {
    window.clearTimeout(treeSearchTimer);
    treeSearchTimer=window.setTimeout(()=>renderTree(search.value),100);
  });
  treeOrderControl?.addEventListener('change', () => {
    treeOrder = (treeOrderControl.value || 'az') as TreeOrder;
    window.localStorage.setItem(TREE_ORDER_KEY, treeOrder);
    renderTree(search.value);
  });
  keywordFilter?.addEventListener('input', renderKeywordCloud);
  root.querySelector<HTMLButtonElement>('[data-workspace-help]')?.addEventListener('click',openHelp);
  root.querySelector<HTMLButtonElement>('[data-close-properties]')?.addEventListener('click',() => root.classList.remove('properties-open'));
  const workspacesSidebar = root.querySelector<HTMLElement>('[data-workspaces-sidebar]');
  const workspacesContent = root.querySelector<HTMLElement>('[data-workspaces-content]');
  const closeWorkspacesBtn = root.querySelector<HTMLButtonElement>('[data-close-workspaces]');

  const closeWorkspaces = () => {
    if (workspacesSidebar) workspacesSidebar.hidden = true;
    root.classList.remove('workspaces-open');
    root.querySelectorAll('.pdf-workspaces-toggle').forEach((el) => el.setAttribute('aria-expanded', 'false'));
    window.dispatchEvent(new CustomEvent('seshat:workspaces-state-changed', { detail: { open: false } }));
    window.dispatchEvent(new Event('resize'));
  };
  closeWorkspacesBtn?.addEventListener('click', closeWorkspaces);

  let workspacesMounted = false;
  let workspacesController: ReturnType<typeof mountWorkspacesPanel> | null = null;
  const toggleWorkspaces = (explicitOpen?: boolean) => {
    if (!workspacesSidebar || !workspacesContent) return;
    const willOpen = typeof explicitOpen === 'boolean' ? explicitOpen : workspacesSidebar.hidden;
    if (willOpen) {
      root.classList.remove('properties-open');
      workspacesSidebar.hidden = false;
      root.classList.add('workspaces-open');
      root.querySelectorAll('.pdf-workspaces-toggle').forEach((el) => el.setAttribute('aria-expanded', 'true'));
      window.dispatchEvent(new CustomEvent('seshat:workspaces-state-changed', { detail: { open: true } }));
      if (!workspacesMounted) {
        workspacesMounted = true;
        workspacesController = mountWorkspacesPanel(workspacesContent, {
          onSave: () => {
            const openDocIds = api.panels
              .filter((p) => p.id.startsWith('document:') || p.id === 'document-preview' || p.id.startsWith('document-split-'))
              .map((p) => p.id);
            return {
              layout: api.toJSON(),
              activeReferenceId: activeReference || undefined,
              openDocumentIds: openDocIds,
              sidebars: {
                propertiesOpen: root.classList.contains('properties-open'),
                sidebarCollapsed: root.classList.contains('collapsed-sidebar'),
                consoleOpen: !consoleDrawer?.hidden,
              },
              variableOptions: {
                theme: localStorage.getItem('seshat-theme') || undefined,
                themePreset: localStorage.getItem('seshat-theme-preset') || undefined,
                treeOrder,
                activeLibraryId: activeLibrary,
                activeSmartFolder,
                activeVirtualFolder,
                treeSearch: search?.value || '',
              },
            };
          },
          onRecall: (ws) => {
            recallWorkspace(ws);
          },
        });
      } else {
        workspacesController?.refresh();
      }
    } else {
      closeWorkspaces();
    }
    window.dispatchEvent(new Event('resize'));
  };

  const recallWorkspace = (ws: SavedWorkspace) => {
    try {
      if (ws.layout) {
        api.fromJSON(ws.layout);
      }
    } catch (err) {
      console.warn('Dockview layout restore warning:', err);
    }
    if (ws.activeReferenceId && references.has(ws.activeReferenceId)) {
      activeReference = ws.activeReferenceId;
      renderProperties(activeReference);
    }
    if (ws.sidebars) {
      if (typeof ws.sidebars.sidebarCollapsed === 'boolean') {
        window.dispatchEvent(new CustomEvent('seshat:set-sidebar', { detail: { collapsed: ws.sidebars.sidebarCollapsed } }));
      }
      if (typeof ws.sidebars.propertiesOpen === 'boolean') {
        root.classList.toggle('properties-open', ws.sidebars.propertiesOpen);
      }
    }
    if (ws.variableOptions) {
      if (ws.variableOptions.treeOrder) {
        treeOrder = ws.variableOptions.treeOrder as any;
        if (treeOrderControl) treeOrderControl.value = treeOrder;
      }
      activeLibrary = ws.variableOptions.activeLibraryId ?? null;
      activeSmartFolder = ws.variableOptions.activeSmartFolder ?? null;
      activeVirtualFolder = (ws.variableOptions.activeVirtualFolder as any) ?? null;
      if (ws.variableOptions.treeSearch !== undefined && search) {
        search.value = ws.variableOptions.treeSearch;
      }
      refreshTable();
      renderTree(search?.value || '');
    }
    setSaveState(`Workspace "${ws.name}" recalled`);
  };

  window.addEventListener('seshat:toggle-workspaces', ((event: CustomEvent<{ open?: boolean }>) => {
    toggleWorkspaces(event.detail?.open);
  }) as EventListener);
  window.addEventListener('seshat:workspace-recall', ((event: CustomEvent<{ workspace?: SavedWorkspace }>) => {
    if (event.detail?.workspace) recallWorkspace(event.detail.workspace);
  }) as EventListener);
  root.querySelector<HTMLButtonElement>('[data-open-workspaces]')?.addEventListener('click', () => toggleWorkspaces());
  window.addEventListener('seshat:toggle-properties',((event: CustomEvent<{referenceId?:string}>) => { const id = event.detail?.referenceId || activeReference; const willOpen = !root.classList.contains('properties-open'); if (willOpen) closeWorkspaces(); root.classList.toggle('properties-open',willOpen); if (willOpen && id) { activeReference = id; renderProperties(id); } window.dispatchEvent(new Event('resize')); }) as EventListener);
  root.querySelector<HTMLButtonElement>('[data-new-library]')?.addEventListener('click', async () => {
    const name = await requestText(activeLibrary ? 'Create folder' : 'Create library', 'Name', '', 'Create');
    if (!name) return;
    const response = await fetch('/api/libraries', { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({ name, parentId: activeLibrary }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { setSaveState(result.error || 'Could not create library', 'error'); return; }
    payload.libraries.push(result.library); renderTree(search.value); setSaveState('library created');
  });
  root.querySelectorAll<HTMLButtonElement>('[data-open-tool]').forEach((button) => {
    button.addEventListener('click', () => {
      const kind = button.dataset.openTool as ToolKind;
      controller.openTool(kind, kind === 'graph' ? null : undefined);
    });
    button.addEventListener('dragstart', (event) => {
      const kind = button.dataset.openTool || '';
      if (!kind || !event.dataTransfer) return;
      event.dataTransfer.setData(TOOL_DRAG_MIME, kind);
      event.dataTransfer.setData('text/plain', button.getAttribute('aria-label') || kind);
      event.dataTransfer.effectAllowed = 'copyMove';
    });
  });
  mountCommandPalette({
    getItems: (): CommandPaletteItem[] => {
      const commands: CommandPaletteItem[] = [
        { id: 'cmd:catalog', category: 'command', title: 'Open Catalog', subtitle: 'Focus the main bibliography table', searchText: 'open catalog table bibliography', run: () => controller.openCatalog() },
        { id: 'cmd:search', category: 'command', title: 'Corpus Search', subtitle: 'Hybrid lexical, semantic & graph search', searchText: 'corpus search hybrid semantic find', run: () => controller.openTool('search') },
        { id: 'cmd:graph', category: 'command', title: 'Knowledge Graph', subtitle: 'Explore global citation and concept graph', searchText: 'knowledge graph citations concepts', run: () => controller.openTool('graph', null) },
        ...(payload.ghostSearchEnabled ? [{ id: 'cmd:ghost', category: 'command' as const, title: 'Ghost Libraries', subtitle: 'Search offline Swarmholler catalog', searchText: 'ghost libraries swarmholler books torrents', run: () => controller.openTool('ghost') }] : []),
        { id: 'cmd:maintain', category: 'command', title: 'Maintain Library', subtitle: 'Bulk curate tags, isolate Zotero orchestration & clean floating items', searchText: 'maintain library tags bulk clean floating zotero orchestration', run: () => controller.openTool('maintain') },
        { id: 'cmd:agent', category: 'command', title: 'AI agent', subtitle: 'Open workspace AI pod', searchText: 'ai agent assistant', run: () => controller.openTool('agent') },
        { id: 'cmd:workspaces', category: 'command', title: 'Workspaces', subtitle: 'Switch or save Dockview layouts', searchText: 'workspaces layouts pods', run: () => root.querySelector<HTMLButtonElement>('[data-open-workspaces]')?.click() },
        { id: 'cmd:sidebar', category: 'command', title: 'Toggle Sidebar', shortcut: '⌘\\', searchText: 'toggle sidebar collapse expand navigation', run: () => { const collapsed = root.classList.contains('collapsed-sidebar'); window.dispatchEvent(new CustomEvent('seshat:set-sidebar', { detail: { collapsed: !collapsed } })); } },
        { id: 'cmd:properties', category: 'command', title: 'Toggle Item Properties', searchText: 'toggle properties inspector sidebar metadata', run: () => root.classList.toggle('properties-open') },
        { id: 'cmd:theme', category: 'command', title: 'Toggle Dark / Light Theme', searchText: 'toggle theme dark light appearance', run: () => root.querySelector<HTMLButtonElement>('[data-toggle-theme]')?.click() },
        { id: 'cmd:console', category: 'command', title: 'Toggle Activity Console', shortcut: '⇧C', searchText: 'activity openalex console logs', run: () => root.querySelector<HTMLButtonElement>('[data-workspace-console-button]')?.click() },
        { id: 'cmd:fullscreen', category: 'command', title: 'Toggle Fullscreen', searchText: 'fullscreen focus mode zen', run: () => root.querySelector<HTMLButtonElement>('[data-toggle-fullscreen]')?.click() },
      ];
      const libs: CommandPaletteItem[] = payload.libraries.map((lib) => ({
        id: `lib:${lib.id}`,
        category: 'library',
        title: lib.name,
        subtitle: `${lib.itemCount} items`,
        badge: lib.access === 'viewer' ? 'shared' : 'library',
        searchText: `library folder ${lib.name} ${lib.description || ''}`,
        run: () => {
          activeLibrary = lib.id;
          activeVirtualFolder = null;
          activeSmartFolder = null;
          activeKeyword = null;
          refreshTable();
          renderTree(search.value);
          controller.openCatalog();
        },
      }));
      const refs: CommandPaletteItem[] = payload.references.map((ref) => ({
        id: `ref:${ref.id}`,
        category: 'reference',
        title: plainInlineTitle(ref.title) || 'Untitled',
        subtitle: [ref.contributorsDisplay, ref.year, ref.citeKey ? `@${ref.citeKey}` : ''].filter(Boolean).join(' · '),
        badge: ref.fileType !== '—' ? ref.fileType : undefined,
        searchText: `${ref.title} ${ref.contributorsDisplay} ${ref.citeKey} ${ref.year} ${ref.tags} ${ref.isbn}`,
        run: ({ split }) => controller.openDocument(ref.id, split),
      }));
      return [...commands, ...libs, ...refs];
    },
  });
  const zoteroButton=root.querySelector<HTMLButtonElement>('[data-zotero-sync]');
  if(zoteroButton){
    type ZoteroLiveStatus={connected?:boolean;syncing?:boolean;lastSyncedAt?:string;lastCheckedAt?:string;lastError?:string;libraryVersion?:number};
    let tooltip:HTMLElement|null=null,lastStatusRead=0;
    const describe=(status:ZoteroLiveStatus)=>status.syncing?'Zotero synchronization in progress'
      :status.lastError?`Last Zotero sync failed · ${status.lastError}`
      :status.lastSyncedAt?`Last Zotero update · ${new Date(status.lastSyncedAt).toLocaleString()}`
      :'Synchronize with Zotero · never synchronized';
    const setTooltip=(message:string)=>{zoteroButton.dataset.tooltip=message;zoteroButton.title=message;zoteroButton.setAttribute('aria-label',message);if(tooltip)tooltip.textContent=message;};
    const applyStatus=(status:ZoteroLiveStatus)=>{zoteroButton.classList.toggle('is-syncing',Boolean(status.syncing));zoteroButton.dataset.syncing=String(Boolean(status.syncing));setTooltip(describe(status));return status;};
    const readStatus=async()=>{const response=await fetch('/api/zotero/connection',{cache:'no-store'});const status=await response.json().catch(()=>({})) as ZoteroLiveStatus;if(!response.ok)throw new Error('Zotero status unavailable');lastStatusRead=Date.now();return applyStatus(status);};
    const wait=(milliseconds:number)=>new Promise((resolve)=>window.setTimeout(resolve,milliseconds));
    const awaitCompletion=async()=>{for(let attempt=0;attempt<600;attempt+=1){await wait(attempt<3?700:2000);const status=await readStatus();if(!status.syncing)return status;}throw new Error('Zotero synchronization continues in the background');};
    const showTooltip=()=>{if(window.matchMedia('(hover:none)').matches)return;tooltip?.remove();tooltip=document.createElement('div');tooltip.className='zotero-sync-tooltip';tooltip.textContent=zoteroButton.dataset.tooltip||zoteroButton.title;document.body.appendChild(tooltip);const bounds=zoteroButton.getBoundingClientRect(),tip=tooltip.getBoundingClientRect();tooltip.style.left=`${Math.max(8,Math.min(window.innerWidth-tip.width-8,bounds.left+bounds.width/2-tip.width/2))}px`;tooltip.style.top=`${Math.min(window.innerHeight-tip.height-8,bounds.bottom+7)}px`;if(Date.now()-lastStatusRead>15_000)void readStatus().catch(()=>undefined);};
    const hideTooltip=()=>{tooltip?.remove();tooltip=null;};
    zoteroButton.addEventListener('pointerenter',showTooltip);zoteroButton.addEventListener('pointerleave',hideTooltip);zoteroButton.addEventListener('blur',hideTooltip);
    const synchronize=async()=>{
      zoteroButton.disabled=true;zoteroButton.classList.remove('is-success','is-error');zoteroButton.classList.add('is-syncing');setTooltip('Zotero synchronization in progress');setSaveState('synchronizing Zotero in background…','saving');
      try{
        const response=await fetch('/api/zotero/sync-now',{method:'POST'});const result=await response.json().catch(()=>({}));
        if(!response.ok&&response.status!==409)throw new Error(result.error||'Zotero synchronization could not start');
        const status=await awaitCompletion();if(status.lastError)throw new Error(status.lastError);
        zoteroButton.classList.remove('is-syncing');zoteroButton.classList.add('is-success');setSaveState('Zotero synchronized');setTooltip(describe(status));window.setTimeout(()=>window.location.reload(),900);
      }catch(error){zoteroButton.classList.remove('is-syncing');zoteroButton.classList.add('is-error');zoteroButton.disabled=false;const message=error instanceof Error?error.message:'Zotero synchronization failed';setTooltip(`Zotero sync failed · ${message}`);setSaveState(message,'error');}
    };
    zoteroButton.addEventListener('click',()=>void synchronize());
    if(zoteroButton.dataset.syncing==='true')void (async()=>{zoteroButton.disabled=true;try{const status=await awaitCompletion();if(status.lastError)throw new Error(status.lastError);window.location.reload();}catch(error){zoteroButton.disabled=false;zoteroButton.classList.remove('is-syncing');setSaveState(error instanceof Error?error.message:'Zotero synchronization failed','error');}})();
  }
  renderTree(); renderKeywordCloud(); renderProperties(activeReference);
}
