import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { filterCommandPaletteItems, type CommandPaletteItem } from '../src/lib/command-palette';
import { sortCatalogRows, type VirtualCatalogColumn } from '../src/lib/catalog-table';

test('Command Palette ranks commands, libraries, and references accurately', () => {
  const noop = () => {};
  const items: CommandPaletteItem[] = [
    { id: 'cmd:ghost', category: 'command', title: 'Ghost Libraries', searchText: 'ghost libraries swarmholler', run: noop },
    { id: 'lib:1', category: 'library', title: 'Musicology', searchText: 'musicology', run: noop },
    { id: 'ref:1', category: 'reference', title: 'Soundscapes of Modernity', subtitle: 'Emily Thompson · 2002', searchText: 'soundscapes of modernity emily thompson 2002', run: noop },
    { id: 'ref:2', category: 'reference', title: 'The Left Hand of Darkness', subtitle: 'Ursula K. Le Guin · 1969', searchText: 'the left hand of darkness ursula le guin 1969', run: noop },
  ];

  const all = filterCommandPaletteItems(items, '');
  assert.equal(all.length, 4);
  assert.equal(all[0].id, 'cmd:ghost');

  const hit = filterCommandPaletteItems(items, 'thompson 2002');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].id, 'ref:1');

  const ghost = filterCommandPaletteItems(items, 'ghost');
  assert.equal(ghost[0].id, 'cmd:ghost');
});

test('Virtual catalog table sorts numeric and text columns cleanly with empty values last', () => {
  type Row = { id: string; title: string; year: number | string };
  const rows: Row[] = [
    { id: '1', title: 'Zebra', year: 2020 },
    { id: '2', title: 'Alpha', year: '' },
    { id: '3', title: 'Beta', year: 1969 },
  ];
  const yearCol: VirtualCatalogColumn<Row> = {
    key: 'year', title: 'Year', group: 'Date', width: 70, defaultVisible: true,
    getValue: (r) => String(r.year),
    getSortValue: (r) => Number(r.year) || Number.NaN,
  };
  const titleCol: VirtualCatalogColumn<Row> = {
    key: 'title', title: 'Title', group: 'Identity', width: 200, defaultVisible: true,
    getValue: (r) => r.title,
  };

  assert.deepEqual(sortCatalogRows(rows, yearCol, 'asc').map((r) => r.id), ['3', '1', '2']);
  assert.deepEqual(sortCatalogRows(rows, yearCol, 'desc').map((r) => r.id), ['1', '3', '2']);
  assert.deepEqual(sortCatalogRows(rows, titleCol, 'asc').map((r) => r.id), ['2', '3', '1']);
});

test('Workspace uses Cmd+P palette, Dockview tab icons, and no Handsontable runtime', async () => {
  const workspaceTs = await readFile(new URL('../src/scripts/workspace.ts', import.meta.url), 'utf8');
  const workspaceAstro = await readFile(new URL('../src/pages/workspace.astro', import.meta.url), 'utf8');
  const paletteTs = await readFile(new URL('../src/lib/command-palette.ts', import.meta.url), 'utf8');

  assert.doesNotMatch(workspaceTs, /from 'handsontable'/);
  assert.doesNotMatch(workspaceAstro, /handsontable\/styles/);
  assert.match(workspaceTs, /createVirtualCatalogTable/);
  assert.match(workspaceTs, /createSeshatTabRenderer/);
  assert.match(workspaceTs, /mountCommandPalette/);
  assert.match(paletteTs, /event\.key\.toLowerCase\(\)\s*===\s*'p'/);
  assert.match(workspaceAstro, /class="workspace-tool-icon"/);
});

test('Date added sorting orders timestamps chronologically and keeps gallery synced with list view', async () => {
  type Row = { id: string; dateAdded: string };
  const rows: Row[] = [
    { id: 'old', dateAdded: '2024-03-10T12:00:00Z' },
    { id: 'missing', dateAdded: '' },
    { id: 'newest', dateAdded: '2026-12-29T18:30:00Z' },
    { id: 'mid', dateAdded: '2025-07-01T09:00:00Z' },
  ];
  const dateAddedCol: VirtualCatalogColumn<Row> = {
    key: 'dateAdded',
    title: 'Date added',
    group: 'System',
    width: 165,
    defaultVisible: true,
    readOnly: true,
    getValue: (r) => r.dateAdded || '',
    getSortValue: (r) => {
      const ts = Date.parse(r.dateAdded || '');
      return Number.isFinite(ts) ? ts : Number.NaN;
    },
  };

  assert.deepEqual(sortCatalogRows(rows, dateAddedCol, 'desc').map((r) => r.id), ['newest', 'mid', 'old', 'missing']);
  assert.deepEqual(sortCatalogRows(rows, dateAddedCol, 'asc').map((r) => r.id), ['old', 'mid', 'newest', 'missing']);

  const workspaceTs = await readFile(new URL('../src/scripts/workspace.ts', import.meta.url), 'utf8');
  assert.match(workspaceTs, /seshat\.catalog\.sort\.v1/);
  assert.match(workspaceTs, /onSortChange:\s*\(next\)\s*=>\s*applyCatalogSort\(next,\s*'table'\)/);
  assert.match(workspaceTs, /catalogGallery\?\.setItems\(getSortedCatalogRows\(\)/);
  assert.match(workspaceTs, /catalog-gallery-sort-menu/);
});
