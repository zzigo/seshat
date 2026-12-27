import { setInlineTitle } from './inline-title';

export interface CatalogGalleryItem {
  id: string;
  title: string;
  persons?: string;
  contributorsDisplay?: string;
  year?: number | string | null;
  type?: string;
  format?: string;
  fileType?: string;
  hasOriginal?: boolean;
  progress?: number;
}

export interface CatalogGalleryOptions<T extends CatalogGalleryItem> {
  host: HTMLElement;
  pageSize?: number;
  isSelected?: (id: string) => boolean;
  onSelect?: (item: T, event: MouseEvent) => void;
  onOpen?: (item: T, event: MouseEvent) => void;
  onContextMenu?: (item: T, event: MouseEvent) => void;
}

export interface CatalogGalleryHandle<T extends CatalogGalleryItem> {
  setItems: (items: T[], resetPage?: boolean) => void;
  syncSelection: () => void;
  destroy: () => void;
}

const COVER_PALETTES = [
  { bg: '#2c3e50', fg: '#f4efe6', accent: '#c9a66b' },
  { bg: '#5a2a27', fg: '#f6efe8', accent: '#d9b08c' },
  { bg: '#264236', fg: '#eef3ee', accent: '#b7c9a8' },
  { bg: '#3e3347', fg: '#f2edf6', accent: '#cbb8d9' },
  { bg: '#4a3d28', fg: '#f6f1e6', accent: '#d8be8a' },
  { bg: '#243b4a', fg: '#edf4f7', accent: '#9bc1d1' },
  { bg: '#3d3a36', fg: '#f2efe9', accent: '#c7beb0' },
];

const paletteFor = (title: string) => {
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) hash = ((hash << 5) - hash + title.charCodeAt(i)) | 0;
  return COVER_PALETTES[Math.abs(hash) % COVER_PALETTES.length];
};

const failedCovers = new Set<string>();

export const createCatalogGallery = <T extends CatalogGalleryItem>(
  options: CatalogGalleryOptions<T>,
): CatalogGalleryHandle<T> => {
  const { host, pageSize = 48, isSelected, onSelect, onOpen, onContextMenu } = options;

  const root = document.createElement('div');
  root.className = 'catalog-gallery-root';

  const scrollArea = document.createElement('div');
  scrollArea.className = 'catalog-gallery-scroll';

  const grid = document.createElement('div');
  grid.className = 'catalog-gallery-grid';

  const pager = document.createElement('div');
  pager.className = 'catalog-gallery-pager';
  pager.hidden = true;

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.textContent = '← Prev';

  const pageLabel = document.createElement('span');
  pageLabel.className = 'catalog-gallery-page-label';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.textContent = 'Next →';

  pager.append(prevBtn, pageLabel, nextBtn);
  scrollArea.append(grid);
  root.append(scrollArea, pager);
  host.replaceChildren(root);

  let allItems: T[] = [];
  let page = 0;
  let observer: IntersectionObserver | null = null;

  const attachCover = (frame: HTMLElement, item: T) => {
    if (failedCovers.has(item.id)) return;
    const load = () => {
      if (failedCovers.has(item.id) || frame.querySelector('img')) return;
      const img = document.createElement('img');
      img.className = 'catalog-gallery-img';
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('load', () => {
        frame.classList.add('has-cover');
      }, { once: true });
      img.addEventListener('error', () => {
        failedCovers.add(item.id);
        img.remove();
      }, { once: true });
      img.src = `/api/library/${encodeURIComponent(item.id)}/cover`;
      frame.append(img);
    };

    if (observer) {
      (frame as HTMLElement & { __loadCover?: () => void }).__loadCover = load;
      observer.observe(frame);
    } else {
      load();
    }
  };

  const render = () => {
    observer?.disconnect();
    grid.replaceChildren();
    scrollArea.scrollTop = 0;

    const totalPages = Math.max(1, Math.ceil(allItems.length / pageSize));
    if (page >= totalPages) page = totalPages - 1;
    if (page < 0) page = 0;

    if (!allItems.length) {
      const empty = document.createElement('div');
      empty.className = 'catalog-gallery-empty';
      empty.textContent = 'No items in this view.';
      grid.append(empty);
      pager.hidden = true;
      return;
    }

    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target as HTMLElement & { __loadCover?: () => void };
            observer?.unobserve(el);
            el.__loadCover?.();
          }
        },
        { root: scrollArea, rootMargin: '180px' },
      );
    }

    const start = page * pageSize;
    const slice = allItems.slice(start, start + pageSize);

    for (const item of slice) {
      const card = document.createElement('article');
      card.className = 'catalog-gallery-card';
      card.dataset.referenceId = item.id;
      if (isSelected?.(item.id)) card.classList.add('is-selected');

      const palette = paletteFor(item.title || item.id);
      const frame = document.createElement('div');
      frame.className = 'catalog-gallery-cover';
      frame.style.setProperty('--cover-bg', palette.bg);
      frame.style.setProperty('--cover-fg', palette.fg);
      frame.style.setProperty('--cover-accent', palette.accent);

      const authorText = item.persons || item.contributorsDisplay || '';
      const fmt = item.format || item.fileType || '';
      const fallback = document.createElement('div');
      fallback.className = 'catalog-gallery-fallback';
      const fAuthor = document.createElement('span');
      fAuthor.className = 'catalog-gallery-fb-author';
      fAuthor.textContent = authorText ? authorText.split(/[;,]/)[0].trim() : (item.type || '');
      const fTitle = document.createElement('strong');
      fTitle.className = 'catalog-gallery-fb-title';
      setInlineTitle(fTitle, item.title);
      const fYear = document.createElement('span');
      fYear.className = 'catalog-gallery-fb-year';
      fYear.textContent = item.year ? String(item.year) : '';
      fallback.append(fAuthor, fTitle, fYear);
      frame.append(fallback);

      if (fmt) {
        const badge = document.createElement('span');
        badge.className = 'catalog-gallery-badge';
        badge.textContent = fmt.toUpperCase();
        frame.append(badge);
      }

      if (item.progress && item.progress > 0) {
        const bar = document.createElement('i');
        bar.className = 'catalog-gallery-progress';
        bar.style.setProperty('--progress', `${Math.max(0, Math.min(100, item.progress))}%`);
        frame.append(bar);
      }

      attachCover(frame, item);

      const meta = document.createElement('div');
      meta.className = 'catalog-gallery-meta';
      const titleEl = document.createElement('strong');
      setInlineTitle(titleEl, item.title);
      titleEl.title = item.title;
      const subEl = document.createElement('small');
      subEl.textContent = [authorText, item.year ? String(item.year) : ''].filter(Boolean).join(' · ');
      meta.append(titleEl, subEl);

      card.append(frame, meta);

      card.addEventListener('click', (event) => {
        onSelect?.(item, event);
      });
      card.addEventListener('dblclick', (event) => {
        onOpen?.(item, event);
      });
      card.addEventListener('contextmenu', (event) => {
        onContextMenu?.(item, event);
      });

      grid.append(card);
    }

    pager.hidden = totalPages <= 1;
    if (totalPages > 1) {
      prevBtn.disabled = page <= 0;
      nextBtn.disabled = page >= totalPages - 1;
      pageLabel.textContent = `Page ${page + 1} / ${totalPages} · ${start + 1}–${Math.min(start + pageSize, allItems.length)} of ${allItems.length}`;
    }
  };

  prevBtn.addEventListener('click', () => {
    if (page > 0) { page -= 1; render(); }
  });
  nextBtn.addEventListener('click', () => {
    const totalPages = Math.max(1, Math.ceil(allItems.length / pageSize));
    if (page < totalPages - 1) { page += 1; render(); }
  });

  return {
    setItems: (items, resetPage = false) => {
      allItems = items;
      if (resetPage) page = 0;
      render();
    },
    syncSelection: () => {
      grid.querySelectorAll<HTMLElement>('.catalog-gallery-card').forEach((card) => {
        const id = card.dataset.referenceId || '';
        card.classList.toggle('is-selected', Boolean(id && isSelected?.(id)));
      });
    },
    destroy: () => {
      observer?.disconnect();
      root.remove();
    },
  };
};
