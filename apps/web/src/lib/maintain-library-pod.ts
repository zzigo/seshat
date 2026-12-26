import { SESHAT_TAG_COLORS, type FloatingItemSummary, type TagStat } from './library-maintenance';

interface MaintenanceOverview {
  zoteroTags: TagStat[];
  seshatTags: TagStat[];
  floatingItems: FloatingItemSummary[];
  totals: {
    references: number;
    zoteroMapped: number;
    floating: number;
    orchestrationTags: number;
    thematicInZoteroTags: number;
    seshatTopics: number;
  };
  syncPolicy: {
    pushMetadataToZotero: boolean;
    pushTagsToZotero: boolean;
  };
}

export interface MountMaintainLibraryPodOptions {
  element: HTMLElement;
  onOpenReference?: (referenceId: string) => void;
  onDataChanged?: () => void;
  addMobileCloseButton?: (header: HTMLElement) => void;
}

const formatBytes = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(2)} GB`;
};

export const mountMaintainLibraryPod = (options: MountMaintainLibraryPodOptions): void => {
  const { element, onOpenReference, onDataChanged, addMobileCloseButton } = options;
  element.classList.remove('future-tool-pod');
  element.classList.add('maintain-pod');

  const header = document.createElement('header');
  header.className = 'maintain-header';

  const titleRow = document.createElement('div');
  titleRow.className = 'maintain-title-row';
  const titleWrap = document.createElement('div');
  const h2 = document.createElement('h2');
  h2.textContent = 'Maintain Library';
  const subtitle = document.createElement('p');
  subtitle.className = 'maintain-subtitle';
  subtitle.textContent = 'Curate tags in bulk, isolate Zotero instrumentation, and clean floating residuals';
  titleWrap.append(h2, subtitle);

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'maintain-btn';
  refreshBtn.textContent = 'Refresh';
  titleRow.append(titleWrap, refreshBtn);
  header.append(titleRow);
  addMobileCloseButton?.(header);

  const tabsNav = document.createElement('div');
  tabsNav.className = 'maintain-tabs';
  const tabButtons = {
    tags: document.createElement('button'),
    floating: document.createElement('button'),
    orphans: document.createElement('button'),
    sync: document.createElement('button'),
  };
  tabButtons.tags.type = 'button';
  tabButtons.tags.textContent = 'Tags & Taxonomy';
  tabButtons.floating.type = 'button';
  tabButtons.floating.textContent = 'Floating Items';
  tabButtons.orphans.type = 'button';
  tabButtons.orphans.textContent = 'Orphan Attachments';
  tabButtons.sync.type = 'button';
  tabButtons.sync.textContent = 'Zotero Shield';
  tabsNav.append(tabButtons.tags, tabButtons.floating, tabButtons.orphans, tabButtons.sync);
  header.append(tabsNav);

  const statusBar = document.createElement('div');
  statusBar.className = 'maintain-status';
  statusBar.textContent = 'Loading library audit…';

  const body = document.createElement('div');
  body.className = 'maintain-body';

  element.replaceChildren(header, statusBar, body);

  let activeTab: 'tags' | 'floating' | 'orphans' | 'sync' = 'tags';
  let data: MaintenanceOverview | null = null;
  type ZoteroOrphan = { key: string; version: number; title: string; filename: string; path: string; linkMode: string; contentType: string; collections: string[] };
  let zoteroOrphans: ZoteroOrphan[] | null = null;
  let orphansLoading = false;
  let tagScope: 'all' | 'orchestration' | 'zotero-thematic' | 'seshat' = 'zotero-thematic';
  let tagSearch = '';
  let floatingSearch = '';
  const selectedTags = new Map<string, TagStat>();
  const selectedFloating = new Set<string>();

  const setStatus = (msg: string, isError = false) => {
    statusBar.textContent = msg;
    statusBar.classList.toggle('is-error', isError);
  };

  const syncTabs = () => {
    (Object.entries(tabButtons) as Array<[typeof activeTab, HTMLButtonElement]>).forEach(([key, btn]) => {
      btn.classList.toggle('is-active', key === activeTab);
    });
  };

  const tagKey = (stat: TagStat) => `${stat.layer}:${stat.tag}`;

  const runTagMutation = async (payload: Record<string, unknown>, successMsg: string) => {
    setStatus('Applying tag update…');
    try {
      const res = await fetch('/api/library/maintenance/tags', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await res.json().catch(() => ({})) as { updatedCount?: number; error?: string };
      if (!res.ok) throw new Error(result.error || 'Tag update failed');
      selectedTags.clear();
      setStatus(`${successMsg} (${result.updatedCount ?? 0} references updated)`);
      await loadOverview();
      onDataChanged?.();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Tag update failed', true);
    }
  };

  const renderTagsTab = () => {
    if (!data) return;
    const controls = document.createElement('div');
    controls.className = 'maintain-controls';

    const scopeRow = document.createElement('div');
    scopeRow.className = 'maintain-scopes';
    const scopes: Array<{ id: typeof tagScope; label: string }> = [
      { id: 'zotero-thematic', label: `Unclassified in Zotero (${data.totals.thematicInZoteroTags})` },
      { id: 'orchestration', label: `Orchestration (${data.totals.orchestrationTags})` },
      { id: 'seshat', label: `Seshat Topics (${data.totals.seshatTopics})` },
      { id: 'all', label: `All (${data.zoteroTags.length + data.seshatTags.length})` },
    ];
    for (const s of scopes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `maintain-pill${tagScope === s.id ? ' is-active' : ''}`;
      btn.textContent = s.label;
      btn.addEventListener('click', () => { tagScope = s.id; selectedTags.clear(); renderCurrentTab(); });
      scopeRow.append(btn);
    }

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.className = 'maintain-input';
    filterInput.placeholder = 'Filter tags…';
    filterInput.value = tagSearch;
    filterInput.addEventListener('input', () => { tagSearch = filterInput.value; renderCurrentTab(); });

    controls.append(scopeRow, filterInput);

    const bulkBar = document.createElement('div');
    bulkBar.className = 'maintain-bulk-bar';
    const countLabel = document.createElement('span');

    const migrateToOrchBtn = document.createElement('button');
    migrateToOrchBtn.type = 'button';
    migrateToOrchBtn.className = 'maintain-btn is-orch';
    migrateToOrchBtn.textContent = 'Move to Orchestration';
    migrateToOrchBtn.title = 'Classifies as Orchestration and moves back into Zotero tags';

    const migrateBtn = document.createElement('button');
    migrateBtn.type = 'button';
    migrateBtn.className = 'maintain-btn is-accent';
    migrateBtn.textContent = 'Move to Seshat Topics';
    migrateBtn.title = 'Removes from Zotero tags and keeps as Seshat-only thematic topics';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'maintain-btn';
    renameBtn.textContent = 'Rename…';

    const mergeBtn = document.createElement('button');
    mergeBtn.type = 'button';
    mergeBtn.className = 'maintain-btn';
    mergeBtn.textContent = 'Merge into…';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'maintain-btn is-danger';
    deleteBtn.textContent = 'Delete';

    const syncTagBulkBar = () => {
      const picked = [...selectedTags.values()];
      const allInZotero = picked.length > 0 && picked.every((t) => t.layer === 'zotero');
      const canMoveToOrch = picked.length > 0 && picked.some((t) => t.layer === 'seshat' || t.kind !== 'orchestration');
      const singleLayer = picked.length > 0 && new Set(picked.map((t) => t.layer)).size === 1 ? picked[0].layer : null;
      countLabel.textContent = `${picked.length} selected`;
      migrateToOrchBtn.disabled = !canMoveToOrch;
      migrateBtn.disabled = !allInZotero;
      renameBtn.disabled = picked.length !== 1;
      mergeBtn.disabled = picked.length < 2 || !singleLayer;
      deleteBtn.disabled = !picked.length || !singleLayer;
    };

    migrateToOrchBtn.addEventListener('click', () => {
      const picked = [...selectedTags.values()];
      if (!picked.length) return;
      void runTagMutation(
        { action: 'migrate-to-orchestration', tags: picked.map((t) => t.tag) },
        `Moved ${picked.length} tag${picked.length === 1 ? '' : 's'} to Orchestration`,
      );
    });

    migrateBtn.addEventListener('click', () => {
      const picked = [...selectedTags.values()];
      if (!picked.length) return;
      void runTagMutation(
        { action: 'migrate-to-seshat', tags: picked.map((t) => t.tag) },
        `Moved ${picked.length} tag${picked.length === 1 ? '' : 's'} to Seshat Topics`,
      );
    });

    renameBtn.addEventListener('click', () => {
      const target = [...selectedTags.values()][0];
      if (!target) return;
      const next = window.prompt(`Rename "${target.tag}" (${target.layer}) to:`, target.tag)?.trim();
      if (!next || next === target.tag) return;
      void runTagMutation(
        { action: 'rename', layer: target.layer, from: target.tag, to: next },
        `Renamed "${target.tag}" → "${next}"`,
      );
    });

    mergeBtn.addEventListener('click', () => {
      const picked = [...selectedTags.values()];
      const singleLayer = picked.length > 0 && new Set(picked.map((t) => t.layer)).size === 1 ? picked[0].layer : null;
      if (!singleLayer || picked.length < 2) return;
      const into = window.prompt(`Merge ${picked.length} tags into:`, picked[0].tag)?.trim();
      if (!into) return;
      void runTagMutation(
        { action: 'merge', layer: singleLayer, tags: picked.map((t) => t.tag), into },
        `Merged ${picked.length} tags into "${into}"`,
      );
    });

    deleteBtn.addEventListener('click', () => {
      const picked = [...selectedTags.values()];
      const singleLayer = picked.length > 0 && new Set(picked.map((t) => t.layer)).size === 1 ? picked[0].layer : null;
      if (!singleLayer || !picked.length) return;
      if (!window.confirm(`Delete ${picked.length} tag${picked.length === 1 ? '' : 's'} from all references in ${singleLayer}?`)) return;
      void runTagMutation(
        { action: 'delete', layer: singleLayer, tags: picked.map((t) => t.tag) },
        `Deleted ${picked.length} tag${picked.length === 1 ? '' : 's'}`,
      );
    });

    syncTagBulkBar();
    bulkBar.append(countLabel, migrateToOrchBtn, migrateBtn, renameBtn, mergeBtn, deleteBtn);

    let listSource: TagStat[] = [];
    if (tagScope === 'orchestration') listSource = data.zoteroTags.filter((t) => t.kind === 'orchestration');
    else if (tagScope === 'zotero-thematic') listSource = data.zoteroTags.filter((t) => t.kind === 'thematic');
    else if (tagScope === 'seshat') listSource = data.seshatTags;
    else listSource = [...data.zoteroTags, ...data.seshatTags];

    const query = tagSearch.trim().toLowerCase();
    const visible = query ? listSource.filter((t) => t.tag.toLowerCase().includes(query)) : listSource;

    const listEl = document.createElement('div');
    listEl.className = 'maintain-list';
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'maintain-empty';
      empty.textContent = 'No tags in this view.';
      listEl.append(empty);
    } else {
      for (const stat of visible.slice(0, 400)) {
        const key = tagKey(stat);
        const row = document.createElement('label');
        row.className = 'maintain-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedTags.has(key);
        cb.addEventListener('change', () => {
          if (cb.checked) selectedTags.set(key, stat);
          else selectedTags.delete(key);
          syncTagBulkBar();
        });

        const chip = document.createElement('span');
        chip.className = `maintain-tag-chip is-${stat.layer === 'seshat' ? 'seshat' : stat.kind}`;
        chip.textContent = stat.tag;
        const applyChipColor = (color: string | null | undefined) => {
          if (color) {
            chip.style.setProperty('--tag-color', color);
            chip.classList.add('has-custom-color');
          } else {
            chip.style.removeProperty('--tag-color');
            chip.classList.remove('has-custom-color');
          }
        };
        applyChipColor(stat.color);

        const meta = document.createElement('span');
        meta.className = 'maintain-row-meta';
        meta.textContent = `${stat.count} item${stat.count === 1 ? '' : 's'} · ${stat.layer === 'seshat' ? 'Seshat-only' : stat.kind === 'orchestration' ? 'Zotero orch.' : 'Zotero'}`;

        row.append(cb, chip);

        if (stat.layer === 'seshat') {
          const swatches = document.createElement('span');
          swatches.className = 'maintain-color-swatches';
          swatches.addEventListener('click', (event) => event.preventDefault());
          const paintTag = async (nextColor: string | null) => {
            stat.color = nextColor;
            applyChipColor(nextColor);
            swatches.querySelectorAll<HTMLButtonElement>('[data-swatch]').forEach((b) => {
              b.classList.toggle('is-active', (b.dataset.swatch || null) === nextColor);
            });
            try {
              const res = await fetch('/api/library/maintenance/tags', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action: 'set-color', layer: 'seshat', tags: [stat.tag], color: nextColor }),
              });
              if (!res.ok) throw new Error('Could not save tag color');
              setStatus(nextColor ? `Painted "${stat.tag}"` : `Cleared color on "${stat.tag}"`);
            } catch (error) {
              setStatus(error instanceof Error ? error.message : 'Color update failed', true);
            }
          };
          for (const hex of SESHAT_TAG_COLORS) {
            const dot = document.createElement('button');
            dot.type = 'button';
            dot.className = `maintain-color-dot${stat.color === hex ? ' is-active' : ''}`;
            dot.dataset.swatch = hex;
            dot.style.background = hex;
            dot.title = `Paint "${stat.tag}" (${hex})`;
            dot.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              void paintTag(stat.color === hex ? null : hex);
            });
            swatches.append(dot);
          }
          row.append(swatches);
        }

        row.append(meta);
        listEl.append(row);
      }
    }

    body.replaceChildren(controls, bulkBar, listEl);
  };

  const renderFloatingTab = () => {
    if (!data) return;
    const query = floatingSearch.trim().toLowerCase();
    const visible = query
      ? data.floatingItems.filter((item) =>
          item.title.toLowerCase().includes(query) || item.citeKey.toLowerCase().includes(query) || item.sourceProvider.toLowerCase().includes(query),
        )
      : data.floatingItems;

    const controls = document.createElement('div');
    controls.className = 'maintain-controls';
    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.className = 'maintain-input';
    filterInput.placeholder = 'Filter floating items not in Zotero…';
    filterInput.value = floatingSearch;
    filterInput.addEventListener('input', () => { floatingSearch = filterInput.value; renderCurrentTab(); });
    controls.append(filterInput);

    const bulkBar = document.createElement('div');
    bulkBar.className = 'maintain-bulk-bar';
    const countLabel = document.createElement('span');

    const selectAllBtn = document.createElement('button');
    selectAllBtn.type = 'button';
    selectAllBtn.className = 'maintain-btn';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'maintain-btn is-danger';

    const syncFloatingBulkBar = () => {
      countLabel.textContent = `${selectedFloating.size} / ${visible.length} selected`;
      selectAllBtn.textContent = selectedFloating.size === visible.length && visible.length ? 'Clear selection' : 'Select all';
      deleteBtn.textContent = `Delete selected (${selectedFloating.size})`;
      deleteBtn.disabled = selectedFloating.size === 0;
    };

    selectAllBtn.addEventListener('click', () => {
      const checkAll = selectedFloating.size !== visible.length;
      if (!checkAll) selectedFloating.clear();
      else visible.forEach((item) => selectedFloating.add(item.id));
      listEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => { box.checked = checkAll; });
      syncFloatingBulkBar();
    });

    deleteBtn.addEventListener('click', async () => {
      const ids = [...selectedFloating];
      if (!ids.length) return;
      if (!window.confirm(`Delete ${ids.length} non-Zotero residual item${ids.length === 1 ? '' : 's'} from Seshat? (Zotero items are protected.)`)) return;
      setStatus(`Deleting ${ids.length} floating items…`);
      try {
        const res = await fetch('/api/library/maintenance/floating', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'delete', ids }),
        });
        const result = await res.json().catch(() => ({})) as { deletedCount?: number; error?: string };
        if (!res.ok) throw new Error(result.error || 'Delete failed');
        selectedFloating.clear();
        setStatus(`Deleted ${result.deletedCount ?? 0} floating items.`);
        await loadOverview();
        onDataChanged?.();
      } catch (error) {
        setStatus(error instanceof Error ? error.message : 'Delete failed', true);
      }
    });

    syncFloatingBulkBar();
    bulkBar.append(countLabel, selectAllBtn, deleteBtn);

    const listEl = document.createElement('div');
    listEl.className = 'maintain-list';
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'maintain-empty';
      empty.textContent = 'No floating items — every reference in Seshat is mapped to Zotero.';
      listEl.append(empty);
    } else {
      for (const item of visible.slice(0, 300)) {
        const row = document.createElement('div');
        row.className = 'maintain-row maintain-floating-row';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedFloating.has(item.id);
        cb.addEventListener('change', () => {
          if (cb.checked) selectedFloating.add(item.id);
          else selectedFloating.delete(item.id);
          syncFloatingBulkBar();
        });

        const info = document.createElement('div');
        info.className = 'maintain-floating-info';
        const titleBtn = document.createElement('button');
        titleBtn.type = 'button';
        titleBtn.className = 'maintain-floating-title';
        titleBtn.textContent = item.title;
        titleBtn.addEventListener('click', () => onOpenReference?.(item.id));

        const sub = document.createElement('div');
        sub.className = 'maintain-row-meta';
        sub.textContent = [
          item.sourceProvider,
          item.year,
          item.hasOriginal ? `${item.format.toUpperCase()} · ${formatBytes(item.sizeBytes)}` : 'no file',
          item.libraryNames.join(', ') || 'unfiled',
        ].filter(Boolean).join(' · ');

        info.append(titleBtn, sub);
        row.append(cb, info);
        listEl.append(row);
      }
    }

    body.replaceChildren(controls, bulkBar, listEl);
  };

  const renderSyncTab = () => {
    if (!data) return;
    const card = document.createElement('div');
    card.className = 'maintain-policy-card';
    card.innerHTML = `
      <h3>Zotero Sync Shield</h3>
      <p>Seshat enriches your Zotero library without polluting your local orchestral instrumentation tags.</p>
      <dl class="maintain-policy-grid">
        <div><dt>Metadata enrichment → Zotero</dt><dd class="is-on">ACTIVE (title, creators, year, abstract, DOI, ISBN, publisher)</dd></div>
        <div><dt>Seshat tags → Zotero</dt><dd class="is-shielded">BLOCKED (Zotero remains sole source of truth for tags)</dd></div>
        <div><dt>Zotero mapped references</dt><dd>${data.totals.zoteroMapped} / ${data.totals.references}</dd></div>
        <div><dt>Floating non-Zotero items</dt><dd>${data.totals.floating}</dd></div>
        <div><dt>Orchestration tags</dt><dd>${data.totals.orchestrationTags}</dd></div>
        <div><dt>Seshat-only topics</dt><dd>${data.totals.seshatTopics}</dd></div>
      </dl>
    `;
    body.replaceChildren(card);
  };

  const loadOrphans = async () => {
    if (orphansLoading) return;
    orphansLoading = true;
    setStatus('Scanning Zotero Web API for standalone attachments without parents…');
    body.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'maintain-empty';
    loading.textContent = 'Scanning Zotero top-level attachments (may take ~30–60s on large libraries)…';
    body.append(loading);
    try {
      const res = await fetch('/api/library/maintenance/orphans', { cache: 'no-store' });
      const payload = await res.json().catch(() => null) as { orphans?: ZoteroOrphan[]; error?: string } | null;
      if (!res.ok || !payload?.orphans) throw new Error(payload?.error || 'Could not scan Zotero orphans');
      zoteroOrphans = payload.orphans;
      tabButtons.orphans.textContent = `Orphan Attachments (${zoteroOrphans.length})`;
      setStatus(`Found ${zoteroOrphans.length} standalone Zotero attachments without parents.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Orphan scan failed', true);
      zoteroOrphans = [];
    } finally {
      orphansLoading = false;
      if (activeTab === 'orphans') renderOrphansTab();
    }
  };

  const renderOrphansTab = () => {
    if (zoteroOrphans === null) {
      void loadOrphans();
      return;
    }
    const bar = document.createElement('div');
    bar.className = 'maintain-bulk-bar';
    const summary = document.createElement('span');
    summary.textContent = `${zoteroOrphans.length} standalone Zotero attachment${zoteroOrphans.length === 1 ? '' : 's'} without parent`;
    const rescanBtn = document.createElement('button');
    rescanBtn.type = 'button';
    rescanBtn.className = 'maintain-btn';
    rescanBtn.textContent = 'Rescan Zotero';
    rescanBtn.addEventListener('click', () => { zoteroOrphans = null; void loadOrphans(); });
    bar.append(summary, rescanBtn);

    const listEl = document.createElement('div');
    listEl.className = 'maintain-list';
    if (!zoteroOrphans.length) {
      const empty = document.createElement('div');
      empty.className = 'maintain-empty';
      empty.textContent = 'No standalone parentless attachments found in Zotero.';
      listEl.append(empty);
    } else {
      for (const item of zoteroOrphans) {
        const row = document.createElement('div');
        row.className = 'maintain-orphan-item';

        const top = document.createElement('div');
        top.className = 'maintain-row maintain-floating-row';
        const info = document.createElement('div');
        info.className = 'maintain-floating-info';
        const titleEl = document.createElement('div');
        titleEl.className = 'maintain-orphan-title';
        titleEl.textContent = item.title || item.filename || item.key;
        const metaEl = document.createElement('div');
        metaEl.className = 'maintain-row-meta';
        metaEl.textContent = `${item.key} · ${item.linkMode} · ${item.path || item.filename}`;
        info.append(titleEl, metaEl);

        const inferBtn = document.createElement('button');
        inferBtn.type = 'button';
        inferBtn.className = 'maintain-btn is-accent';
        inferBtn.textContent = 'Create parent…';

        top.append(info, inferBtn);
        row.append(top);

        const formHost = document.createElement('div');
        row.append(formHost);

        inferBtn.addEventListener('click', async () => {
          if (formHost.childElementCount) { formHost.replaceChildren(); return; }
          inferBtn.disabled = true;
          inferBtn.textContent = 'inferring…';
          try {
            const res = await fetch('/api/library/maintenance/orphans', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'infer', title: item.title, filename: item.filename, path: item.path }),
            });
            const payload = await res.json().catch(() => null) as { draft?: Record<string, string>; error?: string } | null;
            const d = payload?.draft || { itemType: 'book', title: item.title, author: '', date: '', publisher: '', place: '', ISBN: '', language: '' };
            const form = document.createElement('form');
            form.className = 'maintain-orphan-form';
            const field = (name: string, label: string, val: string, isSelect = false) => {
              const wrap = document.createElement('label');
              const span = document.createElement('span');
              span.textContent = label;
              if (isSelect) {
                const sel = document.createElement('select');
                sel.name = name;
                for (const opt of ['book', 'journalArticle', 'thesis', 'conferencePaper', 'document', 'bookSection']) {
                  const o = document.createElement('option'); o.value = opt; o.textContent = opt; if (opt === val) o.selected = true; sel.append(o);
                }
                wrap.append(span, sel);
              } else {
                const inp = document.createElement('input');
                inp.name = name; inp.value = val || '';
                wrap.append(span, inp);
              }
              return wrap;
            };
            form.append(
              field('itemType', 'Type', d.itemType || 'book', true),
              field('title', 'Title', d.title || item.title),
              field('author', 'Author(s) (semicolon-separated)', d.author || ''),
              field('date', 'Year', d.date || ''),
              field('publisher', 'Publisher', d.publisher || ''),
              field('place', 'Place', d.place || ''),
              field('ISBN', 'ISBN', d.ISBN || ''),
              field('language', 'Language', d.language || ''),
            );
            const saveBtn = document.createElement('button');
            saveBtn.type = 'submit';
            saveBtn.className = 'maintain-btn is-accent';
            saveBtn.textContent = 'Create & Link in Zotero';
            form.append(saveBtn);

            form.addEventListener('submit', async (ev) => {
              ev.preventDefault();
              saveBtn.disabled = true;
              saveBtn.textContent = 'creating…';
              const fd = new FormData(form);
              const parent = Object.fromEntries(fd.entries());
              const createRes = await fetch('/api/library/maintenance/orphans', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  action: 'create-parent',
                  attachmentKey: item.key,
                  attachmentVersion: item.version,
                  collections: item.collections,
                  parent,
                }),
              });
              const result = await createRes.json().catch(() => ({})) as { parentKey?: string; error?: string };
              if (!createRes.ok) {
                setStatus(result.error || 'Could not create parent', true);
                saveBtn.disabled = false;
                saveBtn.textContent = 'Create & Link in Zotero';
                return;
              }
              setStatus(`Created parent ${result.parentKey} and linked ${item.key} (linkMode untouched).`);
              zoteroOrphans = (zoteroOrphans || []).filter((o) => o.key !== item.key);
              tabButtons.orphans.textContent = `Orphan Attachments (${zoteroOrphans.length})`;
              row.remove();
            });

            formHost.replaceChildren(form);
          } finally {
            inferBtn.disabled = false;
            inferBtn.textContent = 'Create parent…';
          }
        });

        listEl.append(row);
      }
    }
    body.replaceChildren(bar, listEl);
  };

  const renderCurrentTab = () => {
    syncTabs();
    if (activeTab === 'orphans') { renderOrphansTab(); return; }
    if (!data) return;
    if (activeTab === 'tags') renderTagsTab();
    else if (activeTab === 'floating') renderFloatingTab();
    else renderSyncTab();
  };

  const loadOverview = async () => {
    setStatus('Auditing tags and Zotero mappings…');
    try {
      const res = await fetch('/api/library/maintenance/overview', { cache: 'no-store' });
      const payload = await res.json().catch(() => null) as (MaintenanceOverview & { error?: string }) | null;
      if (!res.ok || !payload) throw new Error(payload?.error || 'Could not load maintenance overview');
      data = payload;
      tabButtons.floating.textContent = `Floating Items (${data.totals.floating})`;
      setStatus(`${data.totals.zoteroMapped} Zotero items · ${data.totals.floating} floating · ${data.totals.orchestrationTags} orchestration tags · ${data.totals.seshatTopics} Seshat topics`);
      renderCurrentTab();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Maintenance audit failed', true);
    }
  };

  tabButtons.tags.addEventListener('click', () => { activeTab = 'tags'; renderCurrentTab(); });
  tabButtons.floating.addEventListener('click', () => { activeTab = 'floating'; renderCurrentTab(); });
  tabButtons.orphans.addEventListener('click', () => { activeTab = 'orphans'; renderCurrentTab(); });
  tabButtons.sync.addEventListener('click', () => { activeTab = 'sync'; renderCurrentTab(); });
  refreshBtn.addEventListener('click', () => void loadOverview());

  void loadOverview();
};
