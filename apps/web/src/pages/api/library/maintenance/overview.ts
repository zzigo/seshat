import type { APIRoute } from 'astro';
import { getCatalog, ownerKeyFor, sessionIdentity } from '../../../../lib/catalog';
import { classifyTagKind, seshatTopicsFromSource, type FloatingItemSummary, type TagRule, type TagStat } from '../../../../lib/library-maintenance';

export const GET: APIRoute = async ({ locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  const catalog = getCatalog();
  await catalog.ensureSchema();

  const [refsRes, zoteroRes, libNamesRes, origRes, rulesRes] = await Promise.all([
    catalog.pool.query(
      `SELECT id, cite_key, title, issued, tags, source, created_at
       FROM catalog_references
       WHERE owner_key = $1
       ORDER BY created_at DESC`,
      [ownerKey],
    ),
    catalog.pool.query('SELECT reference_id FROM catalog_zotero_items WHERE owner_key = $1', [ownerKey]),
    catalog.pool.query(
      `SELECT li.reference_id, array_agg(l.name ORDER BY l.name) AS names
       FROM catalog_library_items li
       JOIN catalog_libraries l ON l.id = li.library_id
       WHERE l.owner_key = $1
       GROUP BY li.reference_id`,
      [ownerKey],
    ),
    catalog.pool.query(
      `SELECT a.reference_id, a.mime_type, a.size_bytes
       FROM catalog_artifacts a
       JOIN catalog_references r ON r.id = a.reference_id
       WHERE r.owner_key = $1 AND a.kind = 'original'`,
      [ownerKey],
    ),
    catalog.pool.query('SELECT tag, kind, color FROM catalog_tag_rules WHERE owner_key = $1', [ownerKey]),
  ]);

  const rulesMap = new Map<string, TagRule>(
    rulesRes.rows.map((r: any) => [
      String(r.tag),
      { kind: r.kind === 'orchestration' ? 'orchestration' : 'thematic', color: r.color ? String(r.color) : null },
    ]),
  );

  const zoteroIds = new Set(zoteroRes.rows.map((r: any) => String(r.reference_id)));
  const libsByRef = new Map<string, string[]>(libNamesRes.rows.map((r: any) => [String(r.reference_id), (r.names || []).map(String)]));
  const origByRef = new Map<string, { mime: string; size: number }>(
    origRes.rows.map((r: any) => [String(r.reference_id), { mime: String(r.mime_type || ''), size: Number(r.size_bytes || 0) }]),
  );

  const zoteroTagMap = new Map<string, { count: number; sampleIds: string[] }>();
  const seshatTagMap = new Map<string, { count: number; sampleIds: string[] }>();
  const floatingItems: FloatingItemSummary[] = [];

  for (const row of refsRes.rows) {
    const id = String(row.id);
    const tags: string[] = Array.isArray(row.tags) ? row.tags.map(String).filter(Boolean) : [];
    for (const tag of tags) {
      const entry = zoteroTagMap.get(tag) || { count: 0, sampleIds: [] };
      entry.count += 1;
      if (entry.sampleIds.length < 5) entry.sampleIds.push(id);
      zoteroTagMap.set(tag, entry);
    }

    const topics = seshatTopicsFromSource(row.source);
    for (const topic of topics) {
      const entry = seshatTagMap.get(topic) || { count: 0, sampleIds: [] };
      entry.count += 1;
      if (entry.sampleIds.length < 5) entry.sampleIds.push(id);
      seshatTagMap.set(topic, entry);
    }

    if (!zoteroIds.has(id)) {
      const orig = origByRef.get(id);
      floatingItems.push({
        id,
        title: String(row.title || 'Untitled'),
        citeKey: String(row.cite_key || ''),
        year: String((row.issued as any)?.year || ''),
        format: orig?.mime ? orig.mime.split('/').pop() || 'file' : '—',
        sizeBytes: orig?.size || 0,
        hasOriginal: Boolean(orig),
        sourceProvider: String((row.source as any)?.provider || 'manual'),
        libraryNames: libsByRef.get(id) || [],
        createdAt: new Date(row.created_at).toISOString(),
      });
    }
  }

  const zoteroTags: TagStat[] = [...zoteroTagMap.entries()]
    .map(([tag, info]) => ({
      tag,
      count: info.count,
      kind: classifyTagKind(tag, rulesMap),
      layer: 'zotero' as const,
      color: rulesMap.get(tag)?.color || null,
      sampleIds: info.sampleIds,
    }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  const seshatTags: TagStat[] = [...seshatTagMap.entries()]
    .map(([tag, info]) => ({
      tag,
      count: info.count,
      kind: 'thematic' as const,
      layer: 'seshat' as const,
      color: rulesMap.get(tag)?.color || null,
      sampleIds: info.sampleIds,
    }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return Response.json({
    zoteroTags,
    seshatTags,
    floatingItems,
    totals: {
      references: refsRes.rows.length,
      zoteroMapped: zoteroIds.size,
      floating: floatingItems.length,
      orchestrationTags: zoteroTags.filter((t) => t.kind === 'orchestration').length,
      thematicInZoteroTags: zoteroTags.filter((t) => t.kind === 'thematic').length,
      seshatTopics: seshatTags.length,
    },
    syncPolicy: {
      pushMetadataToZotero: true,
      pushTagsToZotero: false,
    },
  }, {
    headers: { 'cache-control': 'private, no-store' },
  });
};
