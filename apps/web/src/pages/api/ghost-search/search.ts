import type { APIRoute } from 'astro';
import { ownerKeyFor, sessionIdentity } from '../../../lib/catalog';
import { searchSwarmholler } from '../../../lib/ghost-search';
import { ghostSearchAllowed } from '../../../lib/user-accounts';

export const GET: APIRoute = async ({ url, locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  if (!(await ghostSearchAllowed(session, ownerKey))) {
    return Response.json({ error: 'ghost_search_forbidden' }, { status: 403 });
  }

  const q = url.searchParams.get('q') || '';
  const title = url.searchParams.get('title') || '';
  const author = url.searchParams.get('author') || '';
  const catalog = url.searchParams.get('catalog') || 'all';
  const offset = Number(url.searchParams.get('offset') || 0);
  const magnetsOnly = url.searchParams.get('magnetsOnly') === '1';

  try {
    const result = await searchSwarmholler({ q, title, author, catalog, offset, magnetsOnly });
    return Response.json(result, {
      headers: { 'cache-control': 'private, no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ghost search failed';
    return Response.json({ error: message }, { status: 502 });
  }
};
