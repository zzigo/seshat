import type { APIRoute } from 'astro';
import { getCatalog, ownerKeyFor, sessionIdentity } from '../../../../lib/catalog';
import { normalizeSeshatTopics, seshatTopicsFromSource } from '../../../../lib/library-maintenance';

type TagLayer = 'zotero' | 'seshat';

export const POST: APIRoute = async ({ request, locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  const catalog = getCatalog();
  await catalog.ensureSchema();

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: 'invalid_payload' }, { status: 400 });

  const action = String(body.action || '');
  const layer: TagLayer = body.layer === 'seshat' ? 'seshat' : 'zotero';

  if (action === 'set-item-topics') {
    const referenceId = String(body.referenceId || '').trim();
    if (!referenceId) return Response.json({ error: 'missing_reference_id' }, { status: 400 });
    const topics = normalizeSeshatTopics(body.topics);
    const updated = await catalog.pool.query(
      `UPDATE catalog_references
       SET source = jsonb_set(COALESCE(source, '{}'::jsonb), '{seshatTags}', $3::jsonb, true),
           updated_at = now()
       WHERE owner_key = $1 AND id = $2
       RETURNING id`,
      [ownerKey, referenceId, JSON.stringify(topics)],
    );
    if (!updated.rowCount) return Response.json({ error: 'reference_not_found' }, { status: 404 });
    return Response.json({ ok: true, referenceId, topics });
  }

  if (action === 'set-color') {
    const targetTags = Array.isArray(body.tags) ? body.tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
    if (!targetTags.length) return Response.json({ error: 'no_tags_specified' }, { status: 400 });
    const rawColor = body.color == null ? null : String(body.color).trim();
    const color = rawColor && /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : null;
    for (const tag of targetTags) {
      await catalog.pool.query(
        `INSERT INTO catalog_tag_rules (owner_key, tag, kind, color, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (owner_key, tag) DO UPDATE SET color = excluded.color, updated_at = now()`,
        [ownerKey, tag, layer === 'zotero' ? 'orchestration' : 'thematic', color],
      );
    }
    return Response.json({ ok: true, action, updatedCount: targetTags.length, color });
  }

  if (action === 'rename' || action === 'merge' || action === 'delete' || action === 'migrate-to-seshat' || action === 'migrate-to-orchestration') {
    const targetTags = action === 'rename'
      ? [String(body.from || '').trim()].filter(Boolean)
      : (Array.isArray(body.tags) ? body.tags.map((t) => String(t || '').trim()).filter(Boolean) : []);
    if (!targetTags.length) return Response.json({ error: 'no_tags_specified' }, { status: 400 });

    const replacement = action === 'rename'
      ? String(body.to || '').trim()
      : action === 'merge'
        ? String(body.into || '').trim()
        : '';
    if ((action === 'rename' || action === 'merge') && !replacement) {
      return Response.json({ error: 'missing_replacement_tag' }, { status: 400 });
    }

    const targetSet = new Set(targetTags);
    const refsRes = await catalog.pool.query(
      'SELECT id, tags, source FROM catalog_references WHERE owner_key = $1',
      [ownerKey],
    );

    let updatedCount = 0;
    const client = await catalog.pool.connect();
    try {
      await client.query('BEGIN');
      for (const row of refsRes.rows) {
        const id = String(row.id);
        const currentTags: string[] = Array.isArray(row.tags) ? row.tags.map(String) : [];
        const currentTopics = seshatTopicsFromSource(row.source);

        if (action === 'migrate-to-seshat') {
          const matched = currentTags.filter((t) => targetSet.has(t));
          if (!matched.length) continue;
          const nextTags = currentTags.filter((t) => !targetSet.has(t));
          const nextTopics = normalizeSeshatTopics([...currentTopics, ...matched]);
          await client.query(
            `UPDATE catalog_references
             SET tags = $3::text[],
                 source = jsonb_set(COALESCE(source, '{}'::jsonb), '{seshatTags}', $4::jsonb, true),
                 updated_at = now()
             WHERE owner_key = $1 AND id = $2`,
            [ownerKey, id, nextTags, JSON.stringify(nextTopics)],
          );
          updatedCount += 1;
          continue;
        }

        if (action === 'migrate-to-orchestration') {
          const fromSeshat = currentTopics.filter((t) => targetSet.has(t));
          if (fromSeshat.length) {
            const nextTags = [...new Set([...currentTags, ...fromSeshat])];
            const nextTopics = currentTopics.filter((t) => !targetSet.has(t));
            await client.query(
              `UPDATE catalog_references
               SET tags = $3::text[],
                   source = jsonb_set(COALESCE(source, '{}'::jsonb), '{seshatTags}', $4::jsonb, true),
                   updated_at = now()
               WHERE owner_key = $1 AND id = $2`,
              [ownerKey, id, nextTags, JSON.stringify(nextTopics)],
            );
            updatedCount += 1;
          }
          continue;
        }

        if (layer === 'zotero') {
          if (!currentTags.some((t) => targetSet.has(t))) continue;
          const nextTags = [...new Set(
            currentTags.flatMap((t) => (targetSet.has(t) ? (replacement ? [replacement] : []) : [t])),
          )];
          await client.query(
            'UPDATE catalog_references SET tags = $3::text[], updated_at = now() WHERE owner_key = $1 AND id = $2',
            [ownerKey, id, nextTags],
          );
          updatedCount += 1;
        } else {
          if (!currentTopics.some((t) => targetSet.has(t))) continue;
          const nextTopics = normalizeSeshatTopics(
            currentTopics.flatMap((t) => (targetSet.has(t) ? (replacement ? [replacement] : []) : [t])),
          );
          await client.query(
            `UPDATE catalog_references
             SET source = jsonb_set(COALESCE(source, '{}'::jsonb), '{seshatTags}', $3::jsonb, true),
                 updated_at = now()
             WHERE owner_key = $1 AND id = $2`,
            [ownerKey, id, JSON.stringify(nextTopics)],
          );
          updatedCount += 1;
        }
      }
      if (action === 'migrate-to-orchestration' || action === 'migrate-to-seshat') {
        const nextKind = action === 'migrate-to-orchestration' ? 'orchestration' : 'thematic';
        for (const tag of targetSet) {
          await client.query(
            `INSERT INTO catalog_tag_rules (owner_key, tag, kind, updated_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (owner_key, tag) DO UPDATE SET kind = excluded.kind, updated_at = now()`,
            [ownerKey, tag, nextKind],
          );
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    return Response.json({ ok: true, action, layer, updatedCount });
  }

  return Response.json({ error: 'invalid_action' }, { status: 400 });
};
