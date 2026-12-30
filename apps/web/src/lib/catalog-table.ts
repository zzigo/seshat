import { BIBLATEX_ENTRY_TYPE_VALUES } from '@seshat/core';

export interface VirtualCatalogColumn<T> {
  key: string;
  title: string;
  group: string;
  width: number;
  defaultVisible: boolean;
  readOnly?: boolean;
  editableProp?: string;
  dropdownOptions?: readonly string[];
  className?: string;
  getValue: (row: T) => string;
  getSortValue?: (row: T) => string | number;
  renderCell?: (cell: HTMLElement, row: T) => void;
}

export interface CatalogSortState {
  key: string | null;
  dir: 'asc' | 'desc' | null;
}

export interface VirtualCatalogTableOptions<T extends { id: string; access?: 'owner' | 'viewer' }> {
  container: HTMLElement;
  columns: VirtualCatalogColumn<T>[];
  visibleColumns: Set<string>;
  stickyColumns: number;
  selectedIds: Set<string>;
  initialSort?: CatalogSortState;
  getRowClass?: (row: T, index: number, rows: T[]) => string[];
  onSortChange?: (sort: CatalogSortState) => void;
  onSelectionChange: (ids: string[], primaryId: string | null) => void;
  onRowDoubleClick: (row: T, columnKey: string, event: MouseEvent) => void;
  onRowContextMenu: (row: T, event: MouseEvent) => void;
  onHeaderContextMenu: (event: MouseEvent) => void;
  onCellEdit: (row: T, prop: string, value: string) => void;
  onRowDragStart?: (row: T, event: DragEvent) => void;
  onRowFileDrop?: (row: T, file: File) => void;
}

export interface VirtualCatalogTableHandle<T> {
  loadData: (rows: T[]) => void;
  render: () => void;
  setVisibleColumns: (keys: Set<string>) => void;
  setStickyColumns: (count: number) => void;
  setSort: (sort: CatalogSortState) => void;
  getSort: () => CatalogSortState;
  scrollToId: (id: string) => boolean;
  destroy: () => void;
}

const ROW_HEIGHT = 31;
const OVERSCAN = 10;

export const sortCatalogRows = <T>(
  rows: T[],
  column: VirtualCatalogColumn<T> | undefined,
  direction: 'asc' | 'desc' | null,
): T[] => {
  if (!column || !direction) return rows;
  const factor = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = column.getSortValue ? column.getSortValue(a) : column.getValue(a);
    const vb = column.getSortValue ? column.getSortValue(b) : column.getValue(b);
    if (typeof va === 'number' && typeof vb === 'number') {
      if (Number.isNaN(va) && Number.isNaN(vb)) return 0;
      if (Number.isNaN(va)) return 1;
      if (Number.isNaN(vb)) return -1;
      return (va - vb) * factor;
    }
    const sa = String(va ?? '').trim();
    const sb = String(vb ?? '').trim();
    if (!sa && !sb) return 0;
    if (!sa) return 1;
    if (!sb) return -1;
    return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' }) * factor;
  });
};

export const createVirtualCatalogTable = <T extends { id: string; access?: 'owner' | 'viewer' }>(
  options: VirtualCatalogTableOptions<T>,
): VirtualCatalogTableHandle<T> => {
  const { container, columns, selectedIds } = options;

  let rawRows: T[] = [];
  let displayRows: T[] = [];
  let visibleKeys = new Set(options.visibleColumns);
  let stickyCount = Math.max(0, Math.min(2, options.stickyColumns));
  let sortKey: string | null = options.initialSort?.key ?? null;
  let sortDir: 'asc' | 'desc' | null = options.initialSort?.dir ?? null;
  let anchorIndex = -1;
  let rafId = 0;

  const scroller = document.createElement('div');
  scroller.className = 'vcat-scroller';
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'grid');

  const headerRow = document.createElement('div');
  headerRow.className = 'vcat-header';
  headerRow.setAttribute('role', 'row');

  const bodySpacer = document.createElement('div');
  bodySpacer.className = 'vcat-body';
  bodySpacer.setAttribute('role', 'rowgroup');

  const viewport = document.createElement('div');
  viewport.className = 'vcat-viewport';
  bodySpacer.append(viewport);

  scroller.append(headerRow, bodySpacer);
  container.replaceChildren(scroller);

  const activeColumns = (): VirtualCatalogColumn<T>[] =>
    columns.filter((col) => visibleKeys.has(col.key));

  const computeStickyOffsets = (cols: VirtualCatalogColumn<T>[]): number[] => {
    const offsets: number[] = [];
    let left = 0;
    for (let i = 0; i < cols.length; i += 1) {
      offsets.push(left);
      left += cols[i].width;
    }
    return offsets;
  };

  const applySort = () => {
    const col = sortKey ? columns.find((c) => c.key === sortKey) : undefined;
    displayRows = sortCatalogRows(rawRows, col, sortDir);
  };

  const renderHeader = () => {
    const cols = activeColumns();
    const offsets = computeStickyOffsets(cols);
    const totalWidth = cols.reduce((sum, col) => sum + col.width, 0);
    headerRow.style.width = `${totalWidth}px`;
    bodySpacer.style.width = `${totalWidth}px`;
    headerRow.replaceChildren();

    cols.forEach((col, index) => {
      const th = document.createElement('button');
      th.type = 'button';
      th.className = 'vcat-th';
      th.style.width = `${col.width}px`;
      th.dataset.colKey = col.key;
      if (index < stickyCount) {
        th.classList.add('is-sticky');
        th.style.left = `${offsets[index]}px`;
      }
      const label = document.createElement('span');
      label.textContent = col.title;
      th.append(label);

      if (sortKey === col.key && sortDir) {
        const indicator = document.createElement('span');
        indicator.className = 'vcat-sort-arrow';
        indicator.textContent = sortDir === 'asc' ? '↑' : '↓';
        th.append(indicator);
      }

      th.addEventListener('click', () => {
        if (sortKey !== col.key) {
          sortKey = col.key;
          sortDir = 'asc';
        } else if (sortDir === 'asc') {
          sortDir = 'desc';
        } else {
          sortKey = null;
          sortDir = null;
        }
        applySort();
        renderHeader();
        renderRows();
        options.onSortChange?.({ key: sortKey, dir: sortDir });
      });

      th.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        options.onHeaderContextMenu(event);
      });

      headerRow.append(th);
    });
  };

  const startInlineEdit = (cell: HTMLElement, row: T, col: VirtualCatalogColumn<T>) => {
    if (col.readOnly || !col.editableProp || row.access === 'viewer') return;
    if (cell.querySelector('.vcat-inline-editor')) return;

    const currentValue = col.getValue(row);
    const editor = col.dropdownOptions
      ? document.createElement('select')
      : document.createElement('input');
    editor.className = 'vcat-inline-editor';

    if (editor instanceof HTMLSelectElement) {
      for (const optVal of col.dropdownOptions || BIBLATEX_ENTRY_TYPE_VALUES) {
        const opt = document.createElement('option');
        opt.value = optVal;
        opt.textContent = optVal;
        if (optVal === currentValue) opt.selected = true;
        editor.append(opt);
      }
    } else {
      editor.type = 'text';
      editor.value = currentValue;
    }

    let finished = false;
    const commit = (save: boolean) => {
      if (finished) return;
      finished = true;
      const nextValue = editor.value;
      editor.remove();
      if (save && nextValue !== currentValue) {
        options.onCellEdit(row, col.editableProp!, nextValue);
      }
      renderRows();
    };

    editor.addEventListener('keydown', (event) => {
      const keyEvent = event as KeyboardEvent;
      keyEvent.stopPropagation();
      if (keyEvent.key === 'Enter') { keyEvent.preventDefault(); commit(true); }
      else if (keyEvent.key === 'Escape') { keyEvent.preventDefault(); commit(false); }
    });
    editor.addEventListener('blur', () => commit(true));
    if (editor instanceof HTMLSelectElement) {
      editor.addEventListener('change', () => commit(true));
    }

    cell.replaceChildren(editor);
    editor.focus();
    if (editor instanceof HTMLInputElement) editor.select();
  };

  const selectIndex = (index: number, event?: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }) => {
    const row = displayRows[index];
    if (!row) return;
    if (event?.shiftKey && anchorIndex >= 0 && anchorIndex < displayRows.length) {
      const start = Math.min(anchorIndex, index);
      const end = Math.max(anchorIndex, index);
      selectedIds.clear();
      for (let i = start; i <= end; i += 1) selectedIds.add(displayRows[i].id);
    } else if (event?.metaKey || event?.ctrlKey) {
      if (selectedIds.has(row.id) && selectedIds.size > 1) selectedIds.delete(row.id);
      else selectedIds.add(row.id);
      anchorIndex = index;
    } else {
      selectedIds.clear();
      selectedIds.add(row.id);
      anchorIndex = index;
    }
    options.onSelectionChange([...selectedIds], row.id);
    renderRows();
  };

  const renderRows = () => {
    const cols = activeColumns();
    const offsets = computeStickyOffsets(cols);
    const totalHeight = displayRows.length * ROW_HEIGHT;
    bodySpacer.style.height = `${totalHeight}px`;

    const viewHeight = scroller.clientHeight || 600;
    const scrollTop = scroller.scrollTop;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const end = Math.min(displayRows.length, Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + OVERSCAN);

    viewport.style.transform = `translateY(${start * ROW_HEIGHT}px)`;
    const fragment = document.createDocumentFragment();

    for (let index = start; index < end; index += 1) {
      const row = displayRows[index];
      const rowEl = document.createElement('div');
      rowEl.className = 'vcat-row';
      rowEl.setAttribute('role', 'row');
      rowEl.dataset.rowId = row.id;
      rowEl.style.height = `${ROW_HEIGHT}px`;
      rowEl.draggable = true;

      if (selectedIds.has(row.id)) rowEl.classList.add('is-selected');
      const extraClasses = options.getRowClass?.(row, index, displayRows) || [];
      if (extraClasses.length) rowEl.classList.add(...extraClasses);

      rowEl.addEventListener('click', (event) => {
        selectIndex(index, event);
      });

      rowEl.addEventListener('contextmenu', (event) => {
        if (!selectedIds.has(row.id)) selectIndex(index);
        options.onRowContextMenu(row, event);
      });

      rowEl.addEventListener('dragstart', (event) => {
        if (!selectedIds.has(row.id)) selectIndex(index);
        options.onRowDragStart?.(row, event);
      });

      rowEl.addEventListener('dragover', (event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        rowEl.classList.add('associated-drop-target');
      });
      rowEl.addEventListener('dragleave', () => rowEl.classList.remove('associated-drop-target'));
      rowEl.addEventListener('drop', (event) => {
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        rowEl.classList.remove('associated-drop-target');
        const file = event.dataTransfer.files[0];
        if (file && row.access !== 'viewer') options.onRowFileDrop?.(row, file);
      });

      cols.forEach((col, colIndex) => {
        const cell = document.createElement('div');
        cell.className = `vcat-cell${col.className ? ` ${col.className}` : ''}`;
        cell.setAttribute('role', 'gridcell');
        cell.style.width = `${col.width}px`;
        cell.dataset.colKey = col.key;
        if (colIndex < stickyCount) {
          cell.classList.add('is-sticky');
          cell.style.left = `${offsets[colIndex]}px`;
        }

        if (col.renderCell) {
          col.renderCell(cell, row);
        } else {
          const text = col.getValue(row);
          cell.textContent = text;
          if (text) cell.title = text;
        }

        cell.addEventListener('dblclick', (event) => {
          event.stopPropagation();
          if (event.shiftKey && !col.readOnly && col.editableProp) {
            startInlineEdit(cell, row, col);
            return;
          }
          options.onRowDoubleClick(row, col.key, event);
        });

        rowEl.append(cell);
      });

      fragment.append(rowEl);
    }

    viewport.replaceChildren(fragment);
  };

  const scheduleRender = () => {
    if (rafId) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      renderRows();
    });
  };

  scroller.addEventListener('scroll', scheduleRender, { passive: true });

  scroller.addEventListener('keydown', (event) => {
    if ((event.target as HTMLElement)?.closest('.vcat-inline-editor')) return;
    if (!displayRows.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = anchorIndex < 0 ? 0 : Math.max(0, Math.min(displayRows.length - 1, anchorIndex + delta));
      selectIndex(next, { shiftKey: event.shiftKey });
      const top = next * ROW_HEIGHT;
      const bottom = top + ROW_HEIGHT;
      if (top < scroller.scrollTop) scroller.scrollTop = top;
      else if (bottom > scroller.scrollTop + scroller.clientHeight - ROW_HEIGHT) {
        scroller.scrollTop = Math.max(0, bottom - scroller.clientHeight + ROW_HEIGHT * 2);
      }
    } else if (event.key === 'Enter' && anchorIndex >= 0 && displayRows[anchorIndex]) {
      event.preventDefault();
      options.onRowDoubleClick(displayRows[anchorIndex], 'title', new MouseEvent('dblclick', { altKey: event.altKey }));
    }
  });

  const resizeObserver = new ResizeObserver(() => scheduleRender());
  resizeObserver.observe(scroller);

  renderHeader();

  return {
    loadData(rows: T[]) {
      rawRows = rows;
      applySort();
      renderRows();
    },
    render() {
      renderHeader();
      renderRows();
    },
    setVisibleColumns(keys: Set<string>) {
      visibleKeys = new Set(keys);
      renderHeader();
      renderRows();
    },
    setStickyColumns(count: number) {
      stickyCount = Math.max(0, Math.min(2, count));
      renderHeader();
      renderRows();
    },
    setSort(next: CatalogSortState) {
      sortKey = next.key;
      sortDir = next.key ? next.dir : null;
      applySort();
      renderHeader();
      renderRows();
    },
    getSort(): CatalogSortState {
      return { key: sortKey, dir: sortDir };
    },
    scrollToId(id: string): boolean {
      const idx = displayRows.findIndex((row) => row.id === id);
      if (idx < 0) return false;
      anchorIndex = idx;
      const targetTop = Math.max(0, idx * ROW_HEIGHT - Math.floor((scroller.clientHeight || 400) / 3));
      scroller.scrollTop = targetTop;
      renderRows();
      return true;
    },
    destroy() {
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      scroller.remove();
    },
  };
};
