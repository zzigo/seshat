import { createHash, randomUUID } from 'node:crypto';
import { generateCiteKey, normalizeContributors, parsePublicationYear } from '@seshat/core';
import type { CatalogBibliographyInput } from '@seshat/catalog';

export interface GhostSearchHit {
  title: string;
  author: string;
  year: string;
  lang: string;
  format: string;
  md5: string;
  sourceId: string;
  downloadId: string;
  doi: string;
  url: string;
  btih: string;
  torrentName: string;
  catalog: string;
  contentType: string;
  filesize: number;
  magnetUri: string | null;
  hasManifest: boolean;
}

export interface GhostSearchStatus {
  available: boolean;
  catalogs: string[];
  report?: Record<string, unknown>;
  error?: string;
}

export interface GhostSearchResponse {
  hits: GhostSearchHit[];
  hasMore: boolean;
  offset: number;
  catalog: string;
}

const DEFAULT_SWARMHOLLER_URL = 'http://127.0.0.1:8743';
const PAGE_SIZE = 40;

export const normalizeSwarmhollerUrl = (raw = process.env.SWARMHOLLER_URL): string => {
  const candidate = String(raw || '').trim() || DEFAULT_SWARMHOLLER_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return DEFAULT_SWARMHOLLER_URL;
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return DEFAULT_SWARMHOLLER_URL;
  }
};

export const buildMagnetUri = (btih: string, displayName?: string): string | null => {
  const hash = String(btih || '').trim();
  if (!/^[a-fA-F0-9]{40}$/.test(hash) && !/^[A-Z2-7]{32}$/i.test(hash)) return null;
  const params = new URLSearchParams();
  const base = `magnet:?xt=urn:btih:${hash.toLowerCase()}`;
  const cleanName = String(displayName || '').trim();
  if (cleanName) {
    params.set('dn', cleanName);
    return `${base}&${params.toString()}`;
  }
  return base;
};

const cleanString = (value: unknown): string => String(value ?? '').trim();

export const normalizeSwarmhollerHit = (raw: Record<string, unknown>): GhostSearchHit => {
  const title = cleanString(raw.title) || 'Untitled';
  const author = cleanString(raw.author);
  const year = cleanString(raw.year);
  const lang = cleanString(raw.lang);
  const format = cleanString(raw.format).toLowerCase();
  const md5 = cleanString(raw.md5).toLowerCase();
  const sourceId = cleanString(raw.source_id ?? raw.sourceId ?? raw.record_id);
  const downloadId = cleanString(raw.download_id ?? raw.downloadId) || sourceId;
  const doi = cleanString(raw.doi);
  const url = cleanString(raw.url);
  const btih = cleanString(raw.btih).toLowerCase();
  const torrentName = cleanString(raw.name ?? raw.torrentName);
  const catalog = cleanString(raw.catalog ?? raw.family);
  const contentType = cleanString(raw.content_type ?? raw.contentType);
  const filesize = Number.isFinite(Number(raw.filesize)) ? Math.max(0, Number(raw.filesize)) : 0;
  const magnetUri = buildMagnetUri(btih, torrentName || title);
  const hasManifest = Boolean(/^[a-f0-9]{32}$/.test(md5) && magnetUri && downloadId);

  return {
    title,
    author,
    year,
    lang,
    format,
    md5,
    sourceId,
    downloadId,
    doi,
    url,
    btih,
    torrentName,
    catalog,
    contentType,
    filesize,
    magnetUri,
    hasManifest,
  };
};

const splitAuthors = (rawAuthor: string): Array<{ literal: string; role: 'author' }> => {
  const cleaned = cleanString(rawAuthor);
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\s*;\s*|\s+and\s+|\s*&\s*/i)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 12);
  return parts.map((literal) => ({ literal, role: 'author' as const }));
};

export const ghostHitToStubInput = (hit: GhostSearchHit): CatalogBibliographyInput => {
  const contributors = normalizeContributors(splitAuthors(hit.author));
  const parsedYear = parsePublicationYear(hit.year);
  const issued = parsedYear ? { year: parsedYear, raw: hit.year } : undefined;
  const identifiers: Record<string, string | string[]> = {};
  if (hit.doi) identifiers.doi = hit.doi;
  if (hit.md5) identifiers.md5 = hit.md5;
  const identitySeed = [
    'swarmholler',
    hit.md5 || hit.doi || hit.sourceId || '',
    hit.title.toLowerCase(),
    hit.author.toLowerCase(),
    hit.year,
  ].join('|');
  const originalSha256 = createHash('sha256').update(identitySeed).digest('hex');
  const citeKey = generateCiteKey({
    title: hit.title,
    contributors,
    issued,
  });

  return {
    id: randomUUID(),
    citeKey,
    type: hit.doi ? 'article' : 'book',
    title: hit.title,
    contributors,
    issued,
    identifiers,
    tags: ['ghost-search'],
    language: hit.lang || undefined,
    url: hit.url || (hit.doi ? `https://doi.org/${hit.doi}` : undefined),
    originalSha256,
    source: {
      provider: 'swarmholler',
      ghostSearch: {
        md5: hit.md5 || undefined,
        sourceId: hit.sourceId || undefined,
        downloadId: hit.downloadId || undefined,
        btih: hit.btih || undefined,
        torrentName: hit.torrentName || undefined,
        format: hit.format || undefined,
        catalog: hit.catalog || undefined,
        filesize: hit.filesize || undefined,
      },
    },
  };
};

export const fetchSwarmhollerStatus = async (baseUrl = normalizeSwarmhollerUrl()): Promise<GhostSearchStatus> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const [catalogsRes, statusRes] = await Promise.all([
      fetch(`${baseUrl}/catalogs`, { signal: controller.signal, cache: 'no-store' }),
      fetch(`${baseUrl}/status`, { signal: controller.signal, cache: 'no-store' }).catch(() => null),
    ]);
    if (!catalogsRes.ok) {
      return { available: false, catalogs: [], error: `Swarmholler returned HTTP ${catalogsRes.status}` };
    }
    const rawCatalogs = await catalogsRes.json().catch(() => []);
    const catalogs = Array.isArray(rawCatalogs)
      ? rawCatalogs.map(String).filter((item) => item && item !== 'archive')
      : ['all'];
    const report = statusRes?.ok ? await statusRes.json().catch(() => undefined) : undefined;
    return { available: true, catalogs: catalogs.length ? catalogs : ['all'], report };
  } catch (error) {
    const message = error instanceof Error && error.name === 'AbortError'
      ? 'Swarmholler timed out on loopback'
      : 'Swarmholler service is not reachable';
    return { available: false, catalogs: [], error: message };
  } finally {
    clearTimeout(timer);
  }
};

export const searchSwarmholler = async (
  params: { q?: string; title?: string; author?: string; catalog?: string; offset?: number },
  baseUrl = normalizeSwarmhollerUrl(),
): Promise<GhostSearchResponse> => {
  const q = cleanString(params.q).slice(0, 300);
  const title = cleanString(params.title).slice(0, 200);
  const author = cleanString(params.author).slice(0, 200);
  const catalog = cleanString(params.catalog) || 'all';
  const offset = Math.max(0, Math.min(100_000, Math.floor(Number(params.offset || 0))));

  if (!q && !title && !author) {
    return { hits: [], hasMore: false, offset, catalog };
  }

  const query = new URLSearchParams();
  query.set('catalog', catalog === 'archive' ? 'all' : catalog);
  if (q) query.set('q', q);
  if (title) query.set('title', title);
  if (author) query.set('author', author);
  if (offset > 0) query.set('offset', String(offset));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${baseUrl}/search?${query.toString()}`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(text.trim() || `Swarmholler search failed (${response.status})`);
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Unexpected Swarmholler response');
    const hasMore = rows.length > PAGE_SIZE;
    const hits = rows.slice(0, PAGE_SIZE).map((row) => normalizeSwarmhollerHit(row as Record<string, unknown>));
    return { hits, hasMore, offset, catalog };
  } finally {
    clearTimeout(timer);
  }
};

export const fetchSwarmhollerManifest = async (
  args: { md5: string; id: string },
  baseUrl = normalizeSwarmhollerUrl(),
): Promise<{ filename: string; bytes: Uint8Array }> => {
  const md5 = cleanString(args.md5).toLowerCase();
  const id = cleanString(args.id);
  if (!/^[a-f0-9]{32}$/.test(md5)) throw new Error('Invalid MD5 hash');
  if (!id) throw new Error('Missing source identifier');

  const parsed = new URL(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    // Swarmholler requires Origin to match its loopback Host header on POST /manifest.
    const response = await fetch(`${baseUrl}/manifest`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: parsed.origin,
      },
      body: JSON.stringify({ md5, id }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(payload?.error || `Manifest unavailable (${response.status})`);
    }
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match?.[1] || `${md5}.torrent`;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { filename, bytes };
  } finally {
    clearTimeout(timer);
  }
};
