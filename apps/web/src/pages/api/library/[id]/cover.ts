import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { APIRoute } from 'astro';
import { getCatalog, ownerKeyFor } from '../../../../lib/catalog';
import { lookupGhostCover } from '../../../../lib/ghost-search';
import { getWasabiBucket, getWasabiClient } from '../../../../lib/wasabi';

const execFileAsync = promisify(execFile);
const CACHE_DIR = '/tmp/seshat-covers';
const NEGATIVE_TTL_MS = 1000 * 60 * 60 * 6;
const MAX_PDF_BYTES = 80 * 1024 * 1024;

let activeRenders = 0;
const renderWaiters: Array<() => void> = [];
const withRenderSlot = async <T>(task: () => Promise<T>): Promise<T> => {
  if (activeRenders >= 3) {
    await new Promise<void>((resolve) => renderWaiters.push(resolve));
  }
  activeRenders += 1;
  try {
    return await task();
  } finally {
    activeRenders -= 1;
    renderWaiters.shift()?.();
  }
};

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '');

const streamToFile = async (body: any, outPath: string): Promise<void> => {
  if (!body) throw new Error('empty_body');
  const bytes = typeof body.transformToByteArray === 'function'
    ? await body.transformToByteArray()
    : Buffer.concat(await Array.fromAsync(body as AsyncIterable<Uint8Array>));
  await fs.writeFile(outPath, bytes);
};

export const GET: APIRoute = async ({ locals, params }) => {
  const user = (locals.session as any)?.user;
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) return new Response(null, { status: 401 });

  const id = String(params.id || '').trim();
  const clean = safeId(id);
  if (!clean) return new Response(null, { status: 400 });

  const ownerKey = ownerKeyFor(email);
  const catalog = getCatalog();
  const reference = await catalog.get(ownerKey, id);
  if (!reference) return new Response(null, { status: 404 });

  await fs.mkdir(CACHE_DIR, { recursive: true });
  const pngPath = path.join(CACHE_DIR, `${clean}.png`);
  const jpgPath = path.join(CACHE_DIR, `${clean}.jpg`);
  const nonePath = path.join(CACHE_DIR, `${clean}.none`);

  // 1. Serve from disk cache if available
  for (const [filePath, mime] of [[pngPath, 'image/png'], [jpgPath, 'image/jpeg']] as const) {
    try {
      const buf = await fs.readFile(filePath);
      if (buf.byteLength > 500) {
        return new Response(buf, {
          status: 200,
          headers: { 'content-type': mime, 'cache-control': 'private, max-age=86400' },
        });
      }
    } catch { /* cache miss */ }
  }

  try {
    const st = await fs.stat(nonePath);
    if (Date.now() - st.mtimeMs < NEGATIVE_TTL_MS) {
      return new Response(null, { status: 404, headers: { 'cache-control': 'private, max-age=1800' } });
    }
  } catch { /* no negative cache */ }

  // 2. Try rendering page 1 of linked PDF from Wasabi via mutool
  const original = (reference.artifacts || []).find(
    (a: any) => a.kind === 'original' && (a.provider === 'wasabi' || a.provider === 'wasabi-linked') && a.objectKey,
  );
  const isPdf = Boolean(
    original && (
      String(original.mimeType || '').toLowerCase().includes('pdf')
      || String(original.objectKey || '').toLowerCase().endsWith('.pdf')
    ),
  );

  if (isPdf && original && (!original.sizeBytes || Number(original.sizeBytes) <= MAX_PDF_BYTES)) {
    const rendered = await withRenderSlot(async () => {
      const tmpPdf = path.join(CACHE_DIR, `tmp-${randomUUID()}.pdf`);
      try {
        const obj = await getWasabiClient().send(new GetObjectCommand({
          Bucket: original.bucket || getWasabiBucket(),
          Key: original.objectKey,
        }));
        await streamToFile(obj.Body, tmpPdf);
        await execFileAsync('mutool', ['draw', '-F', 'png', '-r', '84', '-o', pngPath, tmpPdf, '1'], { timeout: 12000 });
        const buf = await fs.readFile(pngPath);
        return buf.byteLength > 500 ? buf : null;
      } catch {
        await fs.unlink(pngPath).catch(() => {});
        return null;
      } finally {
        await fs.unlink(tmpPdf).catch(() => {});
      }
    });
    if (rendered) {
      return new Response(rendered, {
        status: 200,
        headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' },
      });
    }
  }

  // 3. Fallback: Open Library + Google Books cover lookup (same engine as Ghost pod)
  const firstAuthor = (reference.contributors || [])
    .map((c: any) => c.literal || [c.given, c.family].filter(Boolean).join(' '))
    .filter(Boolean)[0] || '';
  const year = reference.issued?.year ? String(reference.issued.year) : '';
  const remote = await lookupGhostCover({ title: reference.title || '', author: firstAuthor, year });

  if (remote.url) {
    try {
      const res = await fetch(remote.url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const arr = new Uint8Array(await res.arrayBuffer());
        if (arr.byteLength > 800) {
          const contentType = res.headers.get('content-type') || 'image/jpeg';
          await fs.writeFile(jpgPath, arr).catch(() => {});
          return new Response(arr, {
            status: 200,
            headers: { 'content-type': contentType, 'cache-control': 'private, max-age=86400' },
          });
        }
      }
    } catch { /* fall through */ }
  }

  await fs.writeFile(nonePath, '').catch(() => {});
  return new Response(null, { status: 404, headers: { 'cache-control': 'private, max-age=1800' } });
};
