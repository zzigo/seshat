import type { APIRoute } from 'astro';
import { ownerKeyFor, sessionIdentity } from '../../../lib/catalog';
import { lookupGhostCover } from '../../../lib/ghost-search';
import { ghostSearchAllowed } from '../../../lib/user-accounts';

export const GET: APIRoute = async ({ url, locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  if (!(await ghostSearchAllowed(session, ownerKey))) {
    return Response.json({ error: 'ghost_search_forbidden' }, { status: 403 });
  }

  const title = url.searchParams.get('title') || '';
  const author = url.searchParams.get('author') || '';
  const year = url.searchParams.get('year') || '';
  if (!title.trim()) {
    return Response.json({ url: null, provider: null }, {
      headers: { 'cache-control': 'private, max-age=300' },
    });
  }

  const result = await lookupGhostCover({ title, author, year });
  return Response.json(result, {
    headers: { 'cache-control': 'private, max-age=86400' },
  });
};
