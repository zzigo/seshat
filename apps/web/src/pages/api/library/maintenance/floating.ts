import type { APIRoute } from 'astro';
import { getCatalog, ownerKeyFor, sessionIdentity } from '../../../../lib/catalog';

// Safely deletes floating/residual references that are NOT linked to Zotero.
export const POST: APIRoute = async ({ request, locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  const catalog = getCatalog();
  await catalog.ensureSchema();

  const body = await request.json().catch(() => null) as { action?: string; ids?: unknown } | null;
  if (body?.action !== 'delete' || !Array.isArray(body.ids)) {
    return Response.json({ error: 'invalid_action' }, { status: 400 });
  }

  const ids = [...new Set(body.ids.map((id) => String(id || '').trim()).filter(Boolean))].slice(0, 500);
  if (!ids.length) return Response.json({ error: 'no_ids_specified' }, { status: 400 });

  // Double-check that none of the target IDs are Zotero-mapped before deleting.
  const zoteroCheck = await catalog.pool.query(
    'SELECT reference_id FROM catalog_zotero_items WHERE owner_key = $1 AND reference_id = ANY($2::text[])',
    [ownerKey, ids],
  );
  const protectedIds = new Set(zoteroCheck.rows.map((r: any) => String(r.reference_id)));
  const deletable = ids.filter((id) => !protectedIds.has(id));

  let deletedCount = 0;
  for (const id of deletable) {
    const res = await catalog.pool.query(
      'DELETE FROM catalog_references WHERE owner_key = $1 AND id = $2',
      [ownerKey, id],
    );
    if (res.rowCount) deletedCount += 1;
  }

  return Response.json({
    ok: true,
    deletedCount,
    skippedZoteroProtected: protectedIds.size,
  });
};
