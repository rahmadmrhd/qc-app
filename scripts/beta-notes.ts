#!/usr/bin/env bun
/**
 * Catatan rilis beta: judul semua PR yang masuk `dev` sejak rilis desktop terakhir (spek 2026-12-29-desktop-beta-design.md).
 * stdin: `git log --first-parent --format=%s%x1f%b%x1e <dasar>..HEAD`.
 */

/** Shortcut: maks. 70 PR agar muat di batas catatan manifest (20.000 karakter); sisanya disebut jumlahnya. */
const MAX_LINES = 70;

export function betaNotes(log: string): string {
  const lines: string[] = [];
  for (const record of log.split('\x1e')) {
    const [subject = '', body = ''] = record.trim().split('\x1f');
    const merged = /^Merge pull request (#\d+) /.exec(subject);
    // Merge commit memuat judul PR di badan; squash merge di subjek, berakhiran `(#n)`.
    if (merged) lines.push(`- ${(body.trim().split('\n')[0] || subject).trim()} (${merged[1]})`);
    else if (/\(#\d+\)$/.test(subject)) lines.push(`- ${subject}`);
  }
  const shown = lines.slice(0, MAX_LINES);
  if (lines.length > MAX_LINES) shown.push(`- dan ${lines.length - MAX_LINES} PR lainnya`);
  return shown.join('\n') || '- Tidak ada PR baru sejak rilis terakhir';
}

if (import.meta.main) console.log(betaNotes(await Bun.stdin.text()));
