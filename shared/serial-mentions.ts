import { normalizeSerial } from './serials';

/** Kandidat saran `@` pada catatan LP / aksi massal LP. */
export interface SerialMentionCandidate {
  serial: string;
  serial2?: string;
  itemLabel: string;
}

const compactOf = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Menyaring kandidat mention `@query` menurut Serial Number (SN 1 / SN 2) maupun tipe/merk Item: mendukung kata kunci
 * berspasi (mis. `Tenda AX300`) dan pencocokan toleran pemisah (`tendaax` cocok ke `Tenda AX300`).
 */
export function filterMentionCandidates<T extends SerialMentionCandidate>(
  candidates: readonly T[],
  query: string,
): T[] {
  const trimmed = query.trim();
  if (trimmed === '') return [...candidates];
  const lower = trimmed.toLowerCase();
  const compact = compactOf(trimmed);
  return candidates.filter((candidate) => {
    const fields = [candidate.serial, candidate.serial2 ?? '', candidate.itemLabel];
    const combined = `${candidate.itemLabel} ${candidate.serial} ${candidate.serial2 ?? ''}`;
    if (
      fields.some((f) => f.toLowerCase().includes(lower)) ||
      combined.toLowerCase().includes(lower)
    ) {
      return true;
    }
    if (compact === '') return false;
    return (
      fields.some((f) => compactOf(f).includes(compact)) || compactOf(combined).includes(compact)
    );
  });
}

/** Menghapus blok kode (fenced & inline) agar isi kode tidak dianggap mention `@`. */
function stripCodeFromMarkdown(markdown: string): string {
  // Fenced code blocks (` ``` ` atau `~~~`)
  const withoutFenced = markdown.replace(
    /(^|\n)[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*(?:```|~~~)[ \t]*(?=\n|$)|$)/g,
    '$1',
  );
  // Inline code (`...`)
  return withoutFenced.replace(/`[^`\n]+`/g, '');
}

const MENTION_MATCH = /(^|[^A-Za-z0-9._%+-])@([A-Za-z0-9][A-Za-z0-9._:/-]{0,63})/g;
const TRAILING_PUNCT = /[.,;:!?)\]}]+$/;

function cleanMentionToken(raw: string): string {
  return raw.replace(TRAILING_PUNCT, '');
}

/**
 * Mengekstrak token `@<serial>` unik (ternormalisasi `normalizeSerial`, urutan kemunculan) di luar blok kode dan
 * alamat surel (mis. `a@b.com` diabaikan karena diawali huruf/angka sebelum `@`).
 */
export function extractMentionTokens(markdown: string): string[] {
  const stripped = stripCodeFromMarkdown(markdown);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const match of stripped.matchAll(MENTION_MATCH)) {
    const rawToken = cleanMentionToken(match[2] ?? '');
    if (rawToken === '') continue;
    const normalized = normalizeSerial(rawToken);
    if (normalized === '' || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

/** Mengembalikan token `@<serial>` pada `markdown` yang tidak cocok dengan daftar serial sah di `knownSerials`. */
export function findUnknownMentions(markdown: string, knownSerials: Iterable<string>): string[] {
  const known = new Set<string>();
  for (const s of knownSerials) {
    const norm = normalizeSerial(s);
    if (norm !== '') known.add(norm);
  }
  return extractMentionTokens(markdown).filter((token) => !known.has(token));
}

export type MentionSegment =
  | { kind: 'text'; value: string }
  | { kind: 'mention'; value: string; serial: string };

/**
 * Memecah teks polos (mis. anak node MarkdownView atau baris surel HTML yang sudah terlepas dari tag) menjadi segmen
 * teks dan segmen mention sah (`knownSerials` berisi serial ternormalisasi).
 */
export function splitTextWithMentions(
  text: string,
  knownSerials: ReadonlySet<string>,
): MentionSegment[] {
  if (knownSerials.size === 0 || !text.includes('@')) {
    return [{ kind: 'text', value: text }];
  }
  const normalizedKnown = new Set<string>();
  for (const s of knownSerials) normalizedKnown.add(normalizeSerial(s));

  const out: MentionSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(MENTION_MATCH)) {
    const prefix = match[1] ?? '';
    const fullMatchStart = match.index ?? 0;
    const atIndex = fullMatchStart + prefix.length;
    const rawGroup = match[2] ?? '';
    const clean = cleanMentionToken(rawGroup);
    if (clean === '') continue;
    const normalized = normalizeSerial(clean);
    if (!normalizedKnown.has(normalized)) continue;
    if (atIndex > cursor) {
      out.push({ kind: 'text', value: text.slice(cursor, atIndex) });
    }
    const mentionEnd = atIndex + 1 + clean.length;
    out.push({
      kind: 'mention',
      value: text.slice(atIndex, mentionEnd),
      serial: normalized,
    });
    cursor = mentionEnd;
  }
  if (out.length === 0) return [{ kind: 'text', value: text }];
  if (cursor < text.length) {
    out.push({ kind: 'text', value: text.slice(cursor) });
  }
  return out;
}
