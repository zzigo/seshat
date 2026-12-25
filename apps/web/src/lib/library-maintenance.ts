export interface TagStat {
  tag: string;
  count: number;
  kind: 'orchestration' | 'thematic';
  layer: 'zotero' | 'seshat';
  color?: string | null;
  sampleIds: string[];
}

export interface TagRule {
  kind: 'orchestration' | 'thematic';
  color?: string | null;
}

export const SESHAT_TAG_COLORS = [
  '#c94a4a',
  '#d97a2b',
  '#c9a227',
  '#2f7d4a',
  '#2c8795',
  '#4b6cb7',
  '#7c5295',
  '#8a6d5c',
] as const;

export interface FloatingItemSummary {
  id: string;
  title: string;
  citeKey: string;
  year: string;
  format: string;
  sizeBytes: number;
  hasOriginal: boolean;
  sourceProvider: string;
  libraryNames: string[];
  createdAt: string;
}

const KNOWN_INSTRUMENT_STEMS = new Set([
  'pno', 'pf', 'piano', 'vl', 'vln', 'vla', 'vc', 'vlc', 'cb', 'db', 'str', 'strings',
  'fl', 'picc', 'ob', 'eh', 'cl', 'bcl', 'fg', 'bsn', 'cfg', 'sax', 'cor', 'hn', 'hrn',
  'tr', 'tpt', 'trb', 'tbn', 'tba', 'timp', 'perc', 'vib', 'mar', 'xyl', 'glock', 'cel',
  'arp', 'hp', 'harp', 'gtr', 'gui', 'mand', 'lute', 'org', 'hpd', 'clav', 'acc', 'band',
  'voc', 'vocal', 'vox', 'sop', 'msop', 'mezzo', 'alto', 'contr', 'ten', 'tenor', 'bar', 'bass',
  'choir', 'chor', 'ch', 'satb', 'ssa', 'ttbb', 'orch', 'ens', 'chamb', 'duo', 'trio', 'qt', 'qnt',
  'elec', 'tape', 'synth', 'live', 'fixed', 'narr', 'rec', 'spk',
]);

/**
 * Recognizes concise orchestral instrumentation notation such as
 * `pno`, `pno.2`, `vocal.2`, `tenor.3`, `vl.2`, `perc.4`, `fl`.
 */
export const isOrchestrationTag = (rawTag: string): boolean => {
  const tag = String(rawTag || '').trim();
  if (!tag || /\s/.test(tag)) return false;
  if (tag.startsWith('z-') || tag.startsWith('z:')) return false;
  const match = tag.match(/^([a-z]{1,9})(?:\.(\d{1,2}))?$/i);
  if (!match) return false;
  const stem = match[1].toLowerCase();
  const hasCount = Boolean(match[2]);
  return hasCount || KNOWN_INSTRUMENT_STEMS.has(stem);
};

export const normalizeSeshatTopics = (input: unknown): string[] => {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[,;\n]+/);
  return [...new Set(raw.map((item) => String(item || '').trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );
};

export const seshatTopicsFromSource = (source: unknown): string[] => {
  const obj = (source && typeof source === 'object' ? source : {}) as Record<string, unknown>;
  return normalizeSeshatTopics(obj.seshatTags ?? []);
};

export const classifyTagKind = (
  tag: string,
  rules?: Map<string, TagRule> | Record<string, TagRule>,
): 'orchestration' | 'thematic' => {
  const explicit = rules instanceof Map ? rules.get(tag)?.kind : rules?.[tag]?.kind;
  if (explicit === 'orchestration' || explicit === 'thematic') return explicit;
  return isOrchestrationTag(tag) ? 'orchestration' : 'thematic';
};
