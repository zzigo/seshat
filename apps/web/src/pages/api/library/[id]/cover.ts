import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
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
const MAX_PDF_BYTES = 18 * 1024 * 1024; // Never download giant PDFs just for a thumbnail
const MAX_ACTIVE_RENDERS = 2;
const MAX_RENDER_QUEUE = 2;

let activeRenders = 0;
const renderWaiters: Array<() => void> = [];

const tryWithRenderSlot = async <T>(task: () => Promise<T>): Promise<{ ran: boolean; value: T | null }> => {
  if (activeRenders >= MAX_ACTIVE_RENDERS) {
    if (renderWaiters.length >= MAX_RENDER_QUEUE) {
      return { ran: false, value: null };
    }
    await new Promise<void>((resolve) => renderWaiters.push(resolve));
  }
  activeRenders += 1;
  try {
    return { ran: true, value: await task() };
  } finally {
    activeRenders -= 1;
    renderWaiters.shift()?.();
  }
};

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '');

const streamToFileLimited = async (body: any, outPath: string, maxBytes: number): Promise<void> => {
  if (!body) throw new Error('empty_body');
  const out = createWriteStream(outPath);
  let written = 0;
  try {
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      written += chunk.byteLength;
      if (written > maxBytes) {
        if (typeof body.destroy === 'function') body.destroy();
        throw new Error('pdf_too_large');
      }
      if (!out.write(chunk)) {
        await new Promise<void>((resolve, reject) => {
          out.once('drain', resolve);
          out.once('error', reject);
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.once('error', reject);
    });
  } catch (err) {
    out.destroy();
    throw err;
  }
};

export const GET: APIRoute = async ({ locals, params }) => {
  const user = (locals.session as any)?.user;
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) return new Response(null, { status: 401 });

  const id = String(params.id || '').trim();
  const clean = safeId(id);
  if (!clean) return new Response(null, { status: 400 });

  await fs.mkdir(CACHE_DIR, { recursive: true });
  const pngPath = path.join(CACHE_DIR, `${clean}.png`);
  const jpgPath = path.join(CACHE_DIR, `${clean}.jpg`);
  const nonePath = path.join(CACHE_DIR, `${clean}.none`);

  // 1. Fast disk cache hit (before even hitting Postgres)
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

  const ownerKey = ownerKeyFor(email);
  const catalog = getCatalog();
  const reference = await catalog.get(ownerKey, id);
  if (!reference) return new Response(null, { status: 404 });

  // 2. Try rendering page 1 of linked PDF from Wasabi via mutool (strict 18MB + 4s caps)
  const original = (reference.artifacts || []).find(
    (a: any) => a.kind === 'original' && (a.provider === 'wasabi' || a.provider === 'wasabi-linked') && a.objectKey,
  );
  const isPdf = Boolean(
    original && (
      String(original.mimeType || '').toLowerCase().includes('pdf')
      || String(original.objectKey || '').toLowerCase().endsWith('.pdf')
    ),
  );

  let busySkipped = false;
  if (isPdf && original && (!original.sizeBytes || Number(original.sizeBytes) <= MAX_PDF_BYTES)) {
    const result = await tryWithRenderSlot(async () => {
      const tmpPdf = path.join(CACHE_DIR, `tmp-${randomUUID()}.pdf`);
      try {
        const obj = await getWasabiClient().send(
          new GetObjectCommand({
            Bucket: original.bucket || getWasabiBucket(),
            Key: original.objectKey,
          }),
          { abortSignal: AbortSignal.timeout(4500) },
        );
        if (obj.ContentLength && obj.ContentLength > MAX_PDF_BYTES) {
          if (typeof (obj.Body as any)?.destroy === 'function') (obj.Body as any).destroy();
          return null;
        }
        await streamToFileLimited(obj.Body, tmpPdf, MAX_PDF_BYTES);
        await execFileAsync('mutool', ['draw', '-F', 'png', '-r', '72', '-o', pngPath, tmpPdf, '1'], { timeout: 4500 });
        const buf = await fs.readFile(pngPath);
        return buf.byteLength > 500 ? buf : null;
      } catch {
        await fs.unlink(pngPath).catch(() => {});
        return null;
      } finally {
        await fs.unlink(tmpPdf).catch(() => {});
      }
    });
    if (!result.ran) {
      busySkipped = true;
    } else if (result.value) {
      return new Response(result.value, {
        status: 200,
        headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' },
      });
    }
  }

  // If server was saturated on PDF renders, fail fast without negative caching
  if (busySkipped) {
    return new Response(null, { status: 503, headers: { 'retry-after': '2', 'cache-control': 'no-store' } });
  }

  // 3. Fallback: Open Library + Google Books cover lookup (strict timeout)
  const firstAuthor = (reference.contributors || [])
    .map((c: any) => c.literal || [c.given, c.family].filter(Boolean).join(' '))
    .filter(Boolean)[0] || '';
  const year = reference.issued?.year ? String(reference.issued.year) : '';
  const remote = await Promise.race([
    lookupGhostCover({ title: reference.title || '', author: firstAuthor, year }),
    new Promise<{ url: null }>((resolve) => setTimeout(() => resolve({ url: null }), 3000)),
  ]);

  if (remote.url) {
    try {
      const res = await fetch(remote.url, { signal: AbortSignal.timeout(3000) });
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
