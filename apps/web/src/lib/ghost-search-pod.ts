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

  filtersRow.append(titleInput, authorInput);
  form.append(primaryRow, filtersRow);
  header.append(form);

  const statusBar = document.createElement('div');
  statusBar.className = 'ghost-pod-status';
  const statusText = document.createElement('span');
  statusText.textContent = 'Ready · query local Swarmholler catalog';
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
  statusBar.append(statusText, pager);

  const resultsEl = document.createElement('div');
  resultsEl.className = 'ghost-pod-results';

  element.replaceChildren(header, statusBar, resultsEl);

  let currentOffset = 0;
  let activeController: AbortController | null = null;

  const setStatus = (message: string, isError = false) => {
    statusText.textContent = message;
    statusText.classList.toggle('is-error', isError);
  };

  const renderEmpty = (message: string) => {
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
      button.textContent = 'Added to Seshat';
      button.classList.add('is-done');
      if (payload.reference) onStubCreated?.(payload.reference);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not add citation stub', true);
      button.disabled = false;
      button.textContent = 'Add stub';
    }
  };

  const renderResults = (data: GhostSearchResponse) => {
    resultsEl.replaceChildren();
    if (!data.hits.length) {
      renderEmpty('No matching records in the local Swarmholler index.');
      return;
    }

    const list = document.createElement('div');
    list.className = 'ghost-pod-list';

    for (const hit of data.hits) {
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

      const actions = document.createElement('div');
      actions.className = 'ghost-hit-actions';

      if (hit.magnetUri) {
        const openMagnet = document.createElement('a');
        openMagnet.className = 'ghost-action-btn is-primary';
        openMagnet.href = hit.magnetUri;
        openMagnet.textContent = 'Open magnet (local)';
        openMagnet.title = 'Opens in your local BitTorrent client';
        actions.append(openMagnet);

        const copyMagnet = document.createElement('button');
        copyMagnet.type = 'button';
        copyMagnet.className = 'ghost-action-btn';
        copyMagnet.textContent = 'Copy magnet';
        copyMagnet.addEventListener('click', async () => {
          const ok = await copyText(hit.magnetUri!);
          copyMagnet.textContent = ok ? 'Copied!' : 'Copy failed';
          window.setTimeout(() => { copyMagnet.textContent = 'Copy magnet'; }, 1400);
        });
        actions.append(copyMagnet);
      }

      if (hit.hasManifest) {
        const manifestBtn = document.createElement('button');
        manifestBtn.type = 'button';
        manifestBtn.className = 'ghost-action-btn';
        manifestBtn.textContent = 'Download .torrent';
        manifestBtn.title = 'Downloads only the .torrent metadata file to your computer';
        manifestBtn.addEventListener('click', () => void downloadManifest(hit, manifestBtn));
        actions.append(manifestBtn);
      }

      const externalUrl = hit.url || (hit.doi ? `https://doi.org/${encodeURIComponent(hit.doi)}` : '');
      if (externalUrl) {
        const openLink = document.createElement('a');
        openLink.className = 'ghost-action-btn';
        openLink.href = externalUrl;
        openLink.target = '_blank';
        openLink.rel = 'noopener noreferrer';
        openLink.textContent = hit.url ? 'Open source' : 'Open DOI';
        actions.append(openLink);
      }

      if (hit.md5) {
        const copyMd5 = document.createElement('button');
        copyMd5.type = 'button';
        copyMd5.className = 'ghost-action-btn';
        copyMd5.textContent = 'Copy MD5';
        copyMd5.addEventListener('click', async () => {
          const ok = await copyText(hit.md5);
          copyMd5.textContent = ok ? 'Copied!' : 'Copy failed';
          window.setTimeout(() => { copyMd5.textContent = 'Copy MD5'; }, 1200);
        });
        actions.append(copyMd5);
      }

      if (!localMatch) {
        const stubBtn = document.createElement('button');
        stubBtn.type = 'button';
        stubBtn.className = 'ghost-action-btn';
        stubBtn.textContent = 'Add stub';
        stubBtn.title = 'Create a metadata-only record in Seshat (attach file later)';
        stubBtn.addEventListener('click', () => void createStub(hit, stubBtn));
        actions.append(stubBtn);
      }

      card.append(actions);
      list.append(card);
    }

    resultsEl.append(list);
  };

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
