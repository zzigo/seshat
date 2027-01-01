import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';

const OWNER_KEY = process.env.SESHAT_OWNER_KEY || 'b08c56bec8ed3d609c76a043e8dc2def';
const BUCKET = process.env.WASABI_BUCKET || 'untref-licmusica';
const ROOT_PREFIX = `${(process.env.WASABI_KEY_PREFIX || 'zzttuntref').replace(/\/+$/, '')}/libros`;
const ABS_DRIVE_PREFIX = '/Users/zztt/Library/CloudStorage/GoogleDrive-lucianoazzigotti@gmail.com/My Drive/libros/';
const DRY_RUN = process.argv.includes('--dry-run');

const nfc = (s) => String(s || '').normalize('NFC');
const mimeFor = (key) => {
  const lower = key.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.epub')) return 'application/epub+zip';
  if (lower.endsWith('.djvu') || lower.endsWith('.djv')) return 'image/vnd.djvu';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.webarchive')) return 'application/x-webarchive';
  return 'application/octet-stream';
};

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const s3 = new S3Client({
  region: process.env.WASABI_REGION || 'us-east-2',
  endpoint: process.env.WASABI_ENDPOINT || 'https://s3.us-east-2.wasabisys.com',
  credentials: {
    accessKeyId: process.env.WASABI_ACCESS_KEY_ID,
    secretAccessKey: process.env.WASABI_SECRET_ACCESS_KEY,
  },
  forcePathStyle: true,
});

// 1. Index all live Wasabi objects under zzttuntref/libros/ (excluding .seshat/)
const wasabiByRelLower = new Map();
let token;
let totalObjects = 0;
while (true) {
  const res = await s3.send(new ListObjectsV2Command({
    Bucket: BUCKET,
    Prefix: `${ROOT_PREFIX}/`,
    ContinuationToken: token,
    MaxKeys: 1000,
  }));
  for (const obj of res.Contents || []) {
    const key = obj.Key || '';
    if (!key || key.includes('/.seshat/') || key.endsWith('/')) continue;
    totalObjects++;
    const rel = key.slice(ROOT_PREFIX.length + 1);
    wasabiByRelLower.set(nfc(rel).toLowerCase(), {
      key,
      size: Number(obj.Size || 0),
      etag: String(obj.ETag || '').replace(/"/g, ''),
    });
  }
  token = res.NextContinuationToken;
  if (!token) break;
}
console.log(`Indexed ${totalObjects} live Wasabi objects under ${BUCKET}/${ROOT_PREFIX}/`);

// 2. Fetch all Zotero linked_file attachments via Zotero Web API
const secret = String(process.env.ZOTERO_CREDENTIAL_SECRET || process.env.AUTH_SECRET || '').trim();
const keyBuf = createHash('sha256').update(`seshat:zotero:v1\0${secret}`).digest();
const decryptApiKey = (encoded) => {
  const [, iv, tag, encrypted] = encoded.split('.');
  const decipher = createDecipheriv('aes-256-gcm', keyBuf, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
};

const connRow = (await pool.query(
  `SELECT library_type, library_id, api_key_ciphertext FROM catalog_zotero_connections WHERE owner_key = $1`,
  [OWNER_KEY],
)).rows[0];
const apiKey = decryptApiKey(connRow.api_key_ciphertext);
const baseUrl = `https://api.zotero.org/${connRow.library_type}/${connRow.library_id}`;
const headers = { 'Zotero-API-Version': '3', 'Zotero-API-Key': apiKey };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchZoteroJson(url, attempt = 0) {
  const res = await fetch(url, { headers });
  const backoffSec = Number(res.headers.get('Backoff') || 0);
  const retryAfterSec = Number(res.headers.get('Retry-After') || 0);
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 6) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Zotero API ${res.status} after ${attempt} retries: ${txt.slice(0, 120)}`);
    }
    const waitMs = Math.max(retryAfterSec, backoffSec, Math.min(30, 2 ** (attempt + 1))) * 1000;
    console.log(`Zotero rate-limited (${res.status}); waiting ${Math.round(waitMs / 1000)}s before retry...`);
    await sleep(waitMs);
    return fetchZoteroJson(url, attempt + 1);
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Zotero API ${res.status}: ${txt.slice(0, 120)}`);
  }
  const data = await res.json();
  if (backoffSec > 0) await sleep(backoffSec * 1000);
  return { res, data };
}

const { res: firstRes, data: firstData } = await fetchZoteroJson(`${baseUrl}/items?itemType=attachment&limit=100&start=0`);
const totalAtts = Number(firstRes.headers.get('Total-Results') || 0);
const starts = [];
for (let s = 100; s < totalAtts; s += 100) starts.push(s);

const pages = new Map([[0, firstData]]);
let idx = 0;
await Promise.all(Array.from({ length: 2 }, async () => {
  while (idx < starts.length) {
    const s = starts[idx++];
    const { data } = await fetchZoteroJson(`${baseUrl}/items?itemType=attachment&limit=100&start=${s}`);
    pages.set(s, data);
    await sleep(120);
  }
}));

// Map parentItemKey -> best matching live Wasabi object
const parentToWasabi = new Map();
for (const [, arr] of [...pages.entries()].sort((a, b) => a[0] - b[0])) {
  for (const it of arr) {
    if (it.data?.linkMode !== 'linked_file' || !it.data?.parentItem || !it.data?.path) continue;
    const rawPath = nfc(it.data.path);
    let rel = null;
    if (rawPath.startsWith('attachments:')) rel = rawPath.slice('attachments:'.length);
    else if (rawPath.startsWith(nfc(ABS_DRIVE_PREFIX))) rel = rawPath.slice(nfc(ABS_DRIVE_PREFIX).length);
    if (!rel) continue;
    const hit = wasabiByRelLower.get(rel.toLowerCase());
    if (hit && !parentToWasabi.has(it.data.parentItem)) {
      parentToWasabi.set(it.data.parentItem, hit);
    }
  }
}
console.log(`Matched ${parentToWasabi.size} Zotero parent items to exact live Wasabi objects.`);

// 3. Reconcile catalog_artifacts (kind = 'original') for all mapped references
const refRows = (await pool.query(`
  SELECT zi.zotero_key, zi.reference_id,
    a.id AS artifact_id, a.provider, a.object_key
  FROM catalog_zotero_items zi
  LEFT JOIN LATERAL (
    SELECT id, provider, object_key
    FROM catalog_artifacts
    WHERE reference_id = zi.reference_id AND kind = 'original'
    ORDER BY (provider IN ('wasabi', 'wasabi-linked')) DESC, created_at DESC
    LIMIT 1
  ) a ON true
  WHERE zi.owner_key = $1
`, [OWNER_KEY])).rows;

let updated = 0;
let inserted = 0;
let alreadyExact = 0;
let skippedDuplicate = 0;
let noMatch = 0;

for (const row of refRows) {
  const hit = parentToWasabi.get(row.zotero_key);
  if (!hit) { noMatch++; continue; }
  if ((row.provider === 'wasabi' || row.provider === 'wasabi-linked') && row.object_key === hit.key) {
    alreadyExact++;
    continue;
  }
  const sha256 = createHash('sha256').update(['wasabi', BUCKET, hit.key, hit.etag || '', hit.size || 0].join('\0')).digest('hex');
  if (!DRY_RUN) {
    try {
      if (row.artifact_id && (row.provider === 'wasabi' || row.provider === 'wasabi-linked')) {
        await pool.query(`
          UPDATE catalog_artifacts
          SET object_key = $2, bucket = $3, mime_type = $4, size_bytes = $5, sha256 = $6, etag = $7
          WHERE id = $1
        `, [row.artifact_id, hit.key, BUCKET, mimeFor(hit.key), hit.size, sha256, hit.etag]);
        updated++;
      } else {
        await pool.query(`
          INSERT INTO catalog_artifacts (id, reference_id, kind, provider, object_key, bucket, mime_type, size_bytes, sha256, etag, created_at)
          VALUES ($1, $2, 'original', 'wasabi-linked', $3, $4, $5, $6, $7, $8, NOW())
        `, [randomUUID(), row.reference_id, hit.key, BUCKET, mimeFor(hit.key), hit.size, sha256, hit.etag]);
        inserted++;
      }
      await pool.query(`
        UPDATE catalog_references
        SET source = jsonb_set(jsonb_set(coalesce(source, '{}'::jsonb), '{wasabiObjectKey}', to_jsonb($3::text), true), '{wasabiStorageRoot}', to_jsonb($4::text), true)
        WHERE owner_key = $1 AND id = $2
      `, [OWNER_KEY, row.reference_id, hit.key, ROOT_PREFIX]);
    } catch (err) {
      if (String(err?.code) === '23505') {
        skippedDuplicate++;
        continue;
      }
      throw err;
    }
  } else {
    if (row.artifact_id && (row.provider === 'wasabi' || row.provider === 'wasabi-linked')) updated++;
    else inserted++;
  }
}

console.log(JSON.stringify({ dryRun: DRY_RUN, totalRefs: refRows.length, alreadyExact, updated, inserted, skippedDuplicate, noMatch }, null, 2));
await pool.end();
