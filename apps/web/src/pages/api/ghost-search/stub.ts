import type { APIRoute } from 'astro';
import { getCatalog, ownerKeyFor, sessionIdentity } from '../../../lib/catalog';
import { ghostHitToStubInput, normalizeSwarmhollerHit } from '../../../lib/ghost-search';
import { ghostSearchAllowed } from '../../../lib/user-accounts';

export const POST: APIRoute = async ({ request, locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  if (!(await ghostSearchAllowed(session, ownerKey))) {
    return Response.json({ error: 'ghost_search_forbidden' }, { status: 403 });
  }

  const body = await request.json().catch(() => null) as { hit?: Record<string, unknown>; libraryId?: string } | null;
  if (!body?.hit || typeof body.hit !== 'object') {
    return Response.json({ error: 'Missing hit payload' }, { status: 400 });
  }

  const hit = normalizeSwarmhollerHit(body.hit);
  if (!hit.title || hit.title === 'Untitled') {
    return Response.json({ error: 'A title is required to create a citation stub' }, { status: 400 });
  }

  const catalog = getCatalog();
  await catalog.ensureSchema();
  const targetLibraryId = String(body.libraryId || '').trim() || `inbox:${ownerKey}`;

  try {
    const input = ghostHitToStubInput(hit);
    const [reference] = await catalog.importBibliography(ownerKey, targetLibraryId, [input], {
      analyzeAutomatically: false,
    });
    return Response.json({ ok: true, reference }, {
      status: 201,
      headers: { 'cache-control': 'private, no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create citation stub';
    return Response.json({ error: message }, { status: 500 });
  }
};
