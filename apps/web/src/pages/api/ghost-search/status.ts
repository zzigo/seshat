import type { APIRoute } from 'astro';
import { ownerKeyFor, sessionIdentity } from '../../../lib/catalog';
import { fetchSwarmhollerStatus } from '../../../lib/ghost-search';
import { ghostSearchAllowed } from '../../../lib/user-accounts';

export const GET: APIRoute = async ({ locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  if (!(await ghostSearchAllowed(session, ownerKey))) {
    return Response.json({ error: 'ghost_search_forbidden' }, { status: 403 });
  }
  const status = await fetchSwarmhollerStatus();
  return Response.json(status, {
    headers: { 'cache-control': 'private, no-store' },
  });
};
