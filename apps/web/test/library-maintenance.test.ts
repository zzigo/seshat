import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { classifyTagKind, isOrchestrationTag, normalizeSeshatTopics, seshatTopicsFromSource } from '../src/lib/library-maintenance';

test('explicit tag rules override heuristic classification', () => {
  const rules = { 'choir.m': { kind: 'orchestration' as const }, 'pno': { kind: 'thematic' as const } };
  assert.equal(classifyTagKind('choir.m', rules), 'orchestration');
  assert.equal(classifyTagKind('pno', rules), 'thematic');
  assert.equal(classifyTagKind('vl.2', rules), 'orchestration');
});

test('recognizes orchestral instrumentation abbreviations and counts', () => {
  for (const tag of ['pno', 'pno.2', 'vocal.2', 'tenor.3', 'vl.2', 'vc', 'fl', 'perc.4', 'satb', 'orch', 'elec']) {
    assert.equal(isOrchestrationTag(tag), true, `expected ${tag} to be orchestration`);
  }
  for (const tag of ['spectralism', 'John Cage', 'z-acoustics', 'contemporary music', 'microtonal harmony', '20th century']) {
    assert.equal(isOrchestrationTag(tag), false, `expected ${tag} to be thematic`);
  }
});

test('normalizes and deduplicates Seshat-only topics', () => {
  assert.deepEqual(normalizeSeshatTopics(['Acoustics', 'acoustics', '  Form ', 'Form']), ['Acoustics', 'acoustics', 'Form']);
  assert.deepEqual(seshatTopicsFromSource({ seshatTags: ['Timbre', 'Space', 'Timbre'] }), ['Space', 'Timbre']);
  assert.deepEqual(seshatTopicsFromSource(null), []);
});

test('zotero-sync never pushes Seshat tags back to Zotero', async () => {
  const syncSrc = await readFile(new URL('../src/lib/zotero-sync.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(syncSrc, /set\('tags',/);
});
