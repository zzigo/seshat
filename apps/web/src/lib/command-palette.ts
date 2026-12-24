export type CommandPaletteCategory = 'command' | 'library' | 'reference';

export interface CommandPaletteItem {
  id: string;
  category: CommandPaletteCategory;
  title: string;
  subtitle?: string;
  badge?: string;
  shortcut?: string;
  searchText: string;
  run: (options: { split: boolean }) => void;
}

export interface MountCommandPaletteOptions {
  getItems: () => CommandPaletteItem[];
  onClose?: () => void;
}

const normalize = (value: string): string =>
  value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export const filterCommandPaletteItems = (
  items: CommandPaletteItem[],
  rawQuery: string,
  limit = 40,
): CommandPaletteItem[] => {
  const query = normalize(rawQuery);
  if (!query) {
    const commands = items.filter((item) => item.category === 'command');
    const libraries = items.filter((item) => item.category === 'library').slice(0, 8);
    const references = items.filter((item) => item.category === 'reference').slice(0, 12);
    return [...commands, ...libraries, ...references].slice(0, limit);
  }

  const tokens = query.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: CommandPaletteItem; score: number }> = [];

  for (const item of items) {
    const haystack = normalize(item.searchText || `${item.title} ${item.subtitle || ''}`);
    if (!tokens.every((token) => haystack.includes(token))) continue;

    const titleNorm = normalize(item.title);
    let score = 0;
    if (titleNorm === query) score += 120;
    else if (titleNorm.startsWith(query)) score += 80;
    else if (titleNorm.includes(query)) score += 45;
    else score += 20;

    if (item.category === 'command') score += 18;
    else if (item.category === 'library') score += 8;

    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  return scored.slice(0, limit).map((entry) => entry.item);
};

const CATEGORY_LABELS: Record<CommandPaletteCategory, string> = {
  command: 'Commands',
  library: 'Libraries',
  reference: 'References',
};

export const mountCommandPalette = (options: MountCommandPaletteOptions) => {
  const dialog = document.createElement('dialog');
  dialog.className = 'seshat-command-palette';
  dialog.setAttribute('aria-label', 'Command palette');

  const shell = document.createElement('div');
  shell.className = 'cmdp-shell';

  const inputWrap = document.createElement('div');
  inputWrap.className = 'cmdp-input-wrap';

  const icon = document.createElement('span');
  icon.className = 'cmdp-search-icon';
  icon.innerHTML = '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="8" cy="8" r="4.5"></circle><path d="m11.5 11.5 3.5 3.5"></path></svg>';

  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'cmdp-input';
  input.placeholder = 'Jump to book, library, or command…';
  input.autocomplete = 'off';
  input.spellcheck = false;

  const hint = document.createElement('kbd');
  hint.className = 'cmdp-kbd';
  hint.textContent = 'ESC';

  inputWrap.append(icon, input, hint);

  const list = document.createElement('div');
  list.className = 'cmdp-list';
  list.setAttribute('role', 'listbox');

  const footer = document.createElement('div');
  footer.className = 'cmdp-footer';
  footer.innerHTML = '<span><kbd>↑↓</kbd> navigate</span><span><kbd>↵</kbd> open</span><span><kbd>⇧↵</kbd> split pane</span>';

  shell.append(inputWrap, list, footer);
  dialog.append(shell);
  document.body.append(dialog);

  let allItems: CommandPaletteItem[] = [];
  let visibleItems: CommandPaletteItem[] = [];
  let activeIndex = 0;

  const close = () => {
    if (dialog.open) dialog.close();
    options.onClose?.();
  };

  const executeActive = (split: boolean) => {
    const chosen = visibleItems[activeIndex];
    if (!chosen) return;
    close();
    chosen.run({ split });
  };

  const render = () => {
    visibleItems = filterCommandPaletteItems(allItems, input.value);
    if (activeIndex >= visibleItems.length) activeIndex = 0;
    list.replaceChildren();

    if (!visibleItems.length) {
      const empty = document.createElement('div');
      empty.className = 'cmdp-empty';
      empty.textContent = 'No matching commands, libraries, or references.';
      list.append(empty);
      return;
    }

    let lastCategory: CommandPaletteCategory | null = null;
    visibleItems.forEach((item, index) => {
      if (item.category !== lastCategory) {
        lastCategory = item.category;
        const groupLabel = document.createElement('div');
        groupLabel.className = 'cmdp-group';
        groupLabel.textContent = CATEGORY_LABELS[item.category];
        list.append(groupLabel);
      }

      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'cmdp-item';
      row.setAttribute('role', 'option');
      row.dataset.index = String(index);
      if (index === activeIndex) {
        row.classList.add('is-active');
        row.setAttribute('aria-selected', 'true');
      }

      const copy = document.createElement('div');
      copy.className = 'cmdp-item-copy';
      const title = document.createElement('span');
      title.className = 'cmdp-item-title';
      title.textContent = item.title;
      copy.append(title);
      if (item.subtitle) {
        const sub = document.createElement('span');
        sub.className = 'cmdp-item-sub';
        sub.textContent = item.subtitle;
        copy.append(sub);
      }

      const trailing = document.createElement('div');
      trailing.className = 'cmdp-item-trailing';
      if (item.badge) {
        const badge = document.createElement('span');
        badge.className = 'cmdp-badge';
        badge.textContent = item.badge;
        trailing.append(badge);
      }
      if (item.shortcut) {
        const kbd = document.createElement('kbd');
        kbd.className = 'cmdp-kbd';
        kbd.textContent = item.shortcut;
        trailing.append(kbd);
      }

      row.append(copy, trailing);
      row.addEventListener('pointerenter', () => {
        if (activeIndex === index) return;
        activeIndex = index;
        syncActiveClass();
      });
      row.addEventListener('click', (event) => {
        activeIndex = index;
        executeActive(event.shiftKey);
      });
      list.append(row);
    });
  };

  const syncActiveClass = () => {
    list.querySelectorAll<HTMLButtonElement>('.cmdp-item').forEach((node) => {
      const isCurrent = Number(node.dataset.index) === activeIndex;
      node.classList.toggle('is-active', isCurrent);
      node.setAttribute('aria-selected', String(isCurrent));
      if (isCurrent) node.scrollIntoView({ block: 'nearest' });
    });
  };

  const open = () => {
    allItems = options.getItems();
    activeIndex = 0;
    input.value = '';
    render();
    if (!dialog.open) dialog.showModal();
    input.focus();
  };

  input.addEventListener('input', () => {
    activeIndex = 0;
    render();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (visibleItems.length) {
        activeIndex = (activeIndex + 1) % visibleItems.length;
        syncActiveClass();
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (visibleItems.length) {
        activeIndex = (activeIndex - 1 + visibleItems.length) % visibleItems.length;
        syncActiveClass();
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      executeActive(event.shiftKey);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });

  const handleGlobalKeydown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      event.stopPropagation();
      if (dialog.open) close();
      else open();
    }
  };
  document.addEventListener('keydown', handleGlobalKeydown, true);

  return {
    open,
    close,
    destroy() {
      document.removeEventListener('keydown', handleGlobalKeydown, true);
      dialog.remove();
    },
  };
};
