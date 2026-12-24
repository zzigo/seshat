import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildMagnetUri,
  ghostHitToStubInput,
  normalizeCoverCacheKey,
  normalizeSwarmhollerHit,
  normalizeSwarmhollerUrl,
} from '../src/lib/ghost-search';

test('normalizes Swarmholler URL with safe loopback fallback', () => {
  assert.equal(normalizeSwarmhollerUrl('http://127.0.0.1:8743/'), 'http://127.0.0.1:8743');
  assert.equal(normalizeSwarmhollerUrl('http://localhost:9000///'), 'http://localhost:9000');
  assert.equal(normalizeSwarmhollerUrl('ftp://invalid.example'), 'http://127.0.0.1:8743');
  assert.equal(normalizeSwarmhollerUrl(''), 'http://127.0.0.1:8743');
});

test('builds magnet URIs only for valid BitTorrent infohashes', () => {
  const hash = 'A'.repeat(40);
  assert.equal(
    buildMagnetUri(hash, 'The Left Hand of Darkness'),
    `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=The+Left+Hand+of+Darkness`,
  );
  assert.equal(buildMagnetUri('not-a-hash', 'Book'), null);
  assert.equal(buildMagnetUri(''), null);
});

test('normalizes Swarmholler hits and computes manifest availability', () => {
  const hit = normalizeSwarmhollerHit({
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    year: '1969',
    lang: 'en',
    format: 'EPUB',
    md5: '0123456789abcdef0123456789abcdef',
    source_id: 'zlib:12345',
    btih: 'b'.repeat(40),
    name: 'zlib_00001.torrent',
    filesize: 1_250_000,
  });

  assert.equal(hit.format, 'epub');
  assert.equal(hit.downloadId, 'zlib:12345');
  assert.equal(hit.hasManifest, true);
  assert.ok(hit.magnetUri?.startsWith(`magnet:?xt=urn:btih:${'b'.repeat(40)}`));

  const noTorrent = normalizeSwarmhollerHit({ title: 'Gutenberg Book', url: 'https://www.gutenberg.org/ebooks/11' });
  assert.equal(noTorrent.magnetUri, null);
  assert.equal(noTorrent.hasManifest, false);
});

test('converts ghost hit into deterministic citation stub input', () => {
  const hit = normalizeSwarmhollerHit({
    title: 'Soundscapes of Modernity',
    author: 'Emily Thompson',
    year: '2002',
    md5: 'abcdef0123456789abcdef0123456789',
    doi: '10.1234/example',
    source_id: 'lg:42',
  });

  const first = ghostHitToStubInput(hit);
  const second = ghostHitToStubInput(hit);
  assert.equal(first.originalSha256, second.originalSha256);
  assert.equal(first.title, 'Soundscapes of Modernity');
  assert.equal(first.issued?.year, 2002);
  assert.equal(first.identifiers.doi, '10.1234/example');
  assert.equal(first.identifiers.md5, 'abcdef0123456789abcdef0123456789');
  assert.equal(first.contributors.length, 1);
  assert.equal((first.source as any).provider, 'swarmholler');
});

test('never exposes server-side BitTorrent downloads and enforces access gating', async () => {
  const clientSrc = await readFile(new URL('../src/lib/ghost-search.ts', import.meta.url), 'utf8');
  const workspaceAstro = await readFile(new URL('../src/pages/workspace.astro', import.meta.url), 'utf8');
  const adminAstro = await readFile(new URL('../src/pages/admin.astro', import.meta.url), 'utf8');
  const searchRoute = await readFile(new URL('../src/pages/api/ghost-search/search.ts', import.meta.url), 'utf8');
  const statusRoute = await readFile(new URL('../src/pages/api/ghost-search/status.ts', import.meta.url), 'utf8');
  const manifestRoute = await readFile(new URL('../src/pages/api/ghost-search/manifest.ts', import.meta.url), 'utf8');
  const stubRoute = await readFile(new URL('../src/pages/api/ghost-search/stub.ts', import.meta.url), 'utf8');
  const coverRoute = await readFile(new URL('../src/pages/api/ghost-search/cover.ts', import.meta.url), 'utf8');

  assert.doesNotMatch(clientSrc, /\/save\b/);
  assert.match(workspaceAstro, /ghostSearchEnabled && <button[^>]*data-open-tool="ghost"/);
  assert.match(adminAstro, /grant-ghost-search/);
  assert.match(adminAstro, /revoke-ghost-search/);
  for (const route of [searchRoute, statusRoute, manifestRoute, stubRoute, coverRoute]) {
    assert.match(route, /ghostSearchAllowed\(session,\s*ownerKey\)/);
  }
});

test('deduplicates cover cache keys across punctuation and secondary authors', () => {
  assert.equal(
    normalizeCoverCacheKey('The Left Hand of Darkness!', 'Ursula K. Le Guin; Intro by Someone'),
    normalizeCoverCacheKey('the left hand of darkness', 'Ursula K. Le Guin'),
  );
});
