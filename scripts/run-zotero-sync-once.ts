import { getCatalog } from '../apps/web/src/lib/catalog.ts';
import { runZoteroSync } from '../apps/web/src/lib/zotero-sync.ts';

const OWNER_KEY = process.env.SESHAT_OWNER_KEY || 'b08c56bec8ed3d609c76a043e8dc2def';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const catalog = getCatalog();

// Wait if another sync is currently running (max 15 min)
for (let attempt = 0; attempt < 180; attempt++) {
  const claim = await catalog.pool.query(`
    UPDATE catalog_zotero_connections
    SET sync_started_at = now(), last_checked_at = now(), updated_at = now()
    WHERE owner_key = $1
      AND (sync_started_at IS NULL OR sync_started_at < now() - interval '30 minutes')
    RETURNING owner_key
  `, [OWNER_KEY]);
  if (claim.rowCount && claim.rowCount > 0) break;
  if (attempt === 0) console.log('Another Zotero sync is running; waiting for it to finish...');
  if (attempt === 179) throw new Error('Timed out waiting for active Zotero sync to finish.');
  await sleep(5_000);
}

try {
  let result;
  for (let tryNum = 1; tryNum <= 4; tryNum++) {
    try {
      result = await runZoteroSync(OWNER_KEY);
      break;
    } catch (err) {
      const msg = String((err as Error)?.message || err);
      if ((msg.includes('ZOTERO_CHANGED_DURING_SCAN') || msg.includes('ZOTERO_SYNC_IN_PROGRESS')) && tryNum < 4) {
        console.log(`Zotero changed during scan (attempt ${tryNum}/4); retrying in 10s...`);
        await sleep(10_000);
        continue;
      }
      throw err;
    }
  }
  await catalog.pool.query(`
    UPDATE catalog_zotero_connections
    SET sync_started_at = NULL, last_error = NULL, idle_sync_checks = 0,
        last_checked_at = now(), updated_at = now()
    WHERE owner_key = $1
  `, [OWNER_KEY]);
  console.log('Zotero sync complete:', JSON.stringify({
    mode: result!.mode,
    remote: result!.remote,
    pulled: result!.pulled,
    pushed: result!.pushed,
  }));
} catch (error) {
  const message = String((error as Error)?.message || error).slice(0, 2000);
  await catalog.pool.query(`
    UPDATE catalog_zotero_connections
    SET sync_started_at = NULL, last_error = $2, updated_at = now()
    WHERE owner_key = $1
  `, [OWNER_KEY, message]);
  throw error;
} finally {
  await catalog.pool.end();
}
