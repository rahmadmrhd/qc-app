#!/usr/bin/env bun
/**
 * Catatan rilis beta: judul semua PR yang masuk `dev` sejak rilis desktop terakhir (spek 2026-12-29-desktop-beta-design.md).
 * stdin: `git log --first-parent --format=%s%x1f%b%x1e <dasar>..HEAD`.
 */

/** Shortcut: maks. 70 PR agar muat di batas catatan manifest (20.000 karakter); sisanya disebut jumlahnya. */
const MAX_LINES = 70;
const MAX_TITLE = 200;

/** Judul PR = teks tak tepercaya: tanpa karakter kontrol atau pengatur arah, panjang dibatasi. */
const clean = (title: string) =>
  title
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, MAX_TITLE);

export function betaNotes(log: string): string {
  const lines: string[] = [];
  for (const record of log.split('\x1e')) {
    const [subject = '', body = ''] = record.trim().split('\x1f');
    const merged = /^Merge pull request (#\d+) /.exec(subject);
    // Merge commit memuat judul PR di badan; squash merge di subjek, berakhiran `(#n)`.
    if (merged) lines.push(`- ${clean(body.trim().split('\n')[0] || subject)} (${merged[1]})`);
    else if (/\(#\d+\)$/.test(subject)) lines.push(`- ${clean(subject)}`);
  }
  const shown = lines.slice(0, MAX_LINES);
  if (lines.length > MAX_LINES) shown.push(`- dan ${lines.length - MAX_LINES} PR lainnya`);
  return shown.join('\n') || '- Tidak ada PR baru yang tercatat';
}

if (import.meta.main) console.log(betaNotes(await Bun.stdin.text()));
