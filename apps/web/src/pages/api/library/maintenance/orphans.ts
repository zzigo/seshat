import type { APIRoute } from 'astro';
import { ownerKeyFor, sessionIdentity } from '../../../../lib/catalog';
import { getZoteroConnection, zoteroProviderFor } from '../../../../lib/zotero-connection';

interface OrphanAttachment {
  key: string;
  version: number;
  title: string;
  filename: string;
  path: string;
  linkMode: string;
  contentType: string;
  collections: string[];
}

export const parseFilenameMetadata = (rawName: string): { title: string; author: string; year: string; publisher: string } => {
  const stem = String(rawName || '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\s*--\s*Anna[’']s Archive$/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Pattern 1: "Author_1960_Title" or "Author, Coauthor 1927 Title"
  const m1 = stem.match(/^([^0-9]{2,60}?)\s+((?:18|19|20)\d{2})\s+(.+)$/);
  if (m1) {
    return { author: m1[1].replace(/[-–—,\s]+$/, '').trim(), year: m1[2], title: m1[3].trim(), publisher: '' };
  }
  // Pattern 2: "Author - Title-Publisher (Year)" or "Author - Title (Year)"
  const m2 = stem.match(/^(.+?)\s+-\s+(.+?)(?:\s*\(((?:18|19|20)\d{2})\))?$/);
  if (m2) {
    const rawRight = m2[2].trim();
    const pubSplit = rawRight.match(/^(.+?)-([A-Z][^-(]{2,50})$/);
    return {
      author: m2[1].trim(),
      title: pubSplit ? pubSplit[1].trim() : rawRight,
      publisher: pubSplit ? pubSplit[2].trim() : '',
      year: m2[3] || '',
    };
  }
  return { title: stem, author: '', year: '', publisher: '' };
};

const lookupBibliographicDraft = async (title: string, author: string, year: string) => {
  const draft = {
    itemType: 'book',
    title,
    author,
    date: year,
    publisher: '',
    place: '',
    ISBN: '',
    language: '',
  };
  if (!title) return draft;

  // 1. Open Library lookup
  try {
    const url = new URL('https://openlibrary.org/search.json');
    url.searchParams.set('title', title);
    if (author) url.searchParams.set('author', author.split(/[,;]/)[0]?.trim() || author);
    url.searchParams.set('fields', 'title,author_name,first_publish_year,publisher,publish_place,isbn,language');
    url.searchParams.set('limit', '3');
    const res = await fetch(url, { headers: { 'user-agent': 'Seshat/0.1 (https://seshat.zztt.org)' }, signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const payload = await res.json().catch(() => null) as { docs?: any[] } | null;
      const best = payload?.docs?.[0];
      if (best?.title) {
        draft.title = String(best.title);
        if (!draft.author && Array.isArray(best.author_name) && best.author_name.length) draft.author = best.author_name.join('; ');
        if (!draft.date && best.first_publish_year) draft.date = String(best.first_publish_year);
        if (Array.isArray(best.publisher) && best.publisher[0]) draft.publisher = String(best.publisher[0]);
        if (Array.isArray(best.publish_place) && best.publish_place[0]) draft.place = String(best.publish_place[0]);
        if (Array.isArray(best.isbn) && best.isbn[0]) draft.ISBN = String(best.isbn[0]);
        if (Array.isArray(best.language) && best.language[0]) draft.language = String(best.language[0]);
        return draft;
      }
    }
  } catch {}

  // 2. Google Books fallback
  const gbKey = String(process.env.GOOGLE_BOOKS_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (gbKey) {
    try {
      const url = new URL('https://www.googleapis.com/books/v1/volumes');
      const authorPart = author ? ` inauthor:${author.split(/[,;]/)[0]?.trim() || author}` : '';
      url.searchParams.set('q', `intitle:${title}${authorPart}`);
      url.searchParams.set('maxResults', '3');
      url.searchParams.set('key', gbKey);
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const payload = await res.json().catch(() => null) as { items?: any[] } | null;
        const info = payload?.items?.[0]?.volumeInfo;
        if (info?.title) {
          draft.title = String(info.title);
          if (!draft.author && Array.isArray(info.authors)) draft.author = info.authors.join('; ');
          if (!draft.date && info.publishedDate) draft.date = String(info.publishedDate).slice(0, 4);
          if (info.publisher) draft.publisher = String(info.publisher);
          if (info.language) draft.language = String(info.language);
          const isbn = (info.industryIdentifiers || []).find((i: any) => i.type === 'ISBN_13' || i.type === 'ISBN_10')?.identifier;
          if (isbn) draft.ISBN = String(isbn);
        }
      }
    } catch {}
  }

  return draft;
};

export const GET: APIRoute = async ({ locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  const conn = await getZoteroConnection(ownerKey);
  if (!conn?.libraryId || !conn.apiKey) {
    return Response.json({ error: 'Zotero is not connected' }, { status: 400 });
  }

  const orphans: OrphanAttachment[] = [];
  let start = 0;
  try {
    while (start < 2000) {
      const res = await fetch(`https://api.zotero.org/${conn.libraryType}/${conn.libraryId}/items/top?itemType=attachment&limit=100&start=${start}`, {
        headers: { 'Zotero-API-Version': '3', 'Zotero-API-Key': conn.apiKey },
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`Zotero returned HTTP ${res.status}`);
      const page = await res.json() as any[];
      for (const item of page) {
        if (item?.data?.itemType === 'attachment' && !item.data.parentItem) {
          orphans.push({
            key: String(item.key),
            version: Number(item.version ?? item.data.version ?? 0),
            title: String(item.data.title || ''),
            filename: String(item.data.filename || ''),
            path: String(item.data.path || ''),
            linkMode: String(item.data.linkMode || ''),
            contentType: String(item.data.contentType || ''),
            collections: Array.isArray(item.data.collections) ? item.data.collections.map(String) : [],
          });
        }
      }
      if (page.length < 100) break;
      start += 100;
    }
    return Response.json({ orphans }, { headers: { 'cache-control': 'private, no-store' } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Failed to scan Zotero orphan attachments' }, { status: 502 });
  }
};

export const POST: APIRoute = async ({ request, locals }) => {
  const session = (locals as any).session;
  const identity = sessionIdentity(session);
  if (!identity.email) return Response.json({ error: 'authentication_required' }, { status: 401 });
  const ownerKey = ownerKeyFor(identity.email);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: 'invalid_payload' }, { status: 400 });

  const action = String(body.action || '');
  if (action === 'infer') {
    const rawName = String(body.title || body.filename || body.path || '').split('/').pop() || '';
    const parsed = parseFilenameMetadata(rawName);
    const draft = await lookupBibliographicDraft(parsed.title, parsed.author, parsed.year);
    if (parsed.publisher && !draft.publisher) draft.publisher = parsed.publisher;
    return Response.json({ ok: true, draft });
  }

  if (action === 'create-parent') {
    const conn = await getZoteroConnection(ownerKey);
    if (!conn?.libraryId || !conn.apiKey) return Response.json({ error: 'Zotero is not connected' }, { status: 400 });
    const provider = await zoteroProviderFor(ownerKey);

    const attachmentKey = String(body.attachmentKey || '').trim();
    const attachmentVersion = Number(body.attachmentVersion || 0);
    const parent = (body.parent || {}) as Record<string, unknown>;
    const collections = Array.isArray(body.collections) ? body.collections.map(String).filter(Boolean) : [];
    const itemType = ['book', 'journalArticle', 'thesis', 'conferencePaper', 'document', 'bookSection', 'report', 'manuscript'].includes(String(parent.itemType))
      ? String(parent.itemType)
      : 'book';
    const title = String(parent.title || '').trim();
    if (!attachmentKey || !title) return Response.json({ error: 'Missing attachmentKey or title' }, { status: 400 });

    const creators = String(parent.author || '')
      .split(/\s*;\s*|\s+and\s+/i)
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => {
        if (name.includes(',')) {
          const [lastName, firstName] = name.split(',').map((s) => s.trim());
          return { creatorType: 'author', firstName: firstName || '', lastName: lastName || name };
        }
        const parts = name.split(/\s+/);
        if (parts.length > 1) {
          return { creatorType: 'author', firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
        }
        return { creatorType: 'author', name };
      });

    try {
      const template = await provider.itemTemplate(itemType);
      const itemData: Record<string, unknown> = { ...template, itemType, title, collections };
      if ('creators' in template) itemData.creators = creators;
      if ('date' in template && parent.date) itemData.date = String(parent.date);
      if ('publisher' in template && parent.publisher) itemData.publisher = String(parent.publisher);
      if ('place' in template && parent.place) itemData.place = String(parent.place);
      if ('ISBN' in template && parent.ISBN) itemData.ISBN = String(parent.ISBN);
      if ('language' in template && parent.language) itemData.language = String(parent.language);
      if ('abstractNote' in template && parent.abstractNote) itemData.abstractNote = String(parent.abstractNote);

      const created = await provider.createItem(itemData);
      const parentKey = created.key;

      // Re-parent the existing standalone attachment without ever touching linkMode.
      const patchRes = await fetch(`https://api.zotero.org/${conn.libraryType}/${conn.libraryId}/items/${attachmentKey}`, {
        method: 'PATCH',
        headers: {
          'Zotero-API-Version': '3',
          'Zotero-API-Key': conn.apiKey,
          'Content-Type': 'application/json',
          'If-Unmodified-Since-Version': String(attachmentVersion),
        },
        body: JSON.stringify({ parentItem: parentKey }),
      });
      if (!patchRes.ok) {
        throw new Error(`Parent created (${parentKey}), but re-parenting attachment failed (${patchRes.status})`);
      }

      return Response.json({ ok: true, parentKey, attachmentKey });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : 'Could not create parent' }, { status: 502 });
    }
  }

  return Response.json({ error: 'invalid_action' }, { status: 400 });
};
