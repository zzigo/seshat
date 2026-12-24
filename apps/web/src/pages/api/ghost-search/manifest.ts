import type { APIRoute } from 'astro';
import { ownerKeyFor, sessionIdentity } from '../../../lib/catalog';
import { fetchSwarmhollerManifest } from '../../../lib/ghost-search';
import { ghostSearchAllowed } from '../../../lib/user-accounts';

// Serves only the .torrent metadata file (fetched via Wayback/cache) to the user's browser
// so BitTorrent transfers run exclusively on the user's local machine, never on Hetzner.
export const POST: APIRoute = async ({ request, locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  if (!(await ghostSearchAllowed(session, ownerKey))) {
    return Response.json({ error: 'ghost_search_forbidden' }, { status: 403 });
  }

  const body = await request.json().catch(() => null) as { md5?: string; id?: string } | null;
  if (!body?.md5 || !body?.id) {
    return Response.json({ error: 'Missing md5 or id' }, { status: 400 });
  }

  try {
    const { filename, bytes } = await fetchSwarmhollerManifest({ md5: body.md5, id: body.id });
    const safeFilename = filename.replace(/[^A-Za-z0-9._-]+/g, '_') || 'release.torrent';
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'content-type': 'application/x-bittorrent',
        'content-disposition': `attachment; filename="${safeFilename}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Manifest unavailable';
    return Response.json({ error: message }, { status: 422 });
  }
};
