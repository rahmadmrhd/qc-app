#!/usr/bin/env bun
/**
 * Versi beta desktop = versi rilis berikutnya + `-yymmdd-ii` (spek 2026-12-29-desktop-beta-design.md).
 * stdin: satu baris "<run_number> <created_at>" per run workflow beta; env RUN = nomor run ini.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bumpFromFragments, nextVersion, wibDate } from './release-prepare';

export function betaVersion(input: {
  current: string;
  fragments: string[];
  runs: { number: number; createdAt: string }[];
  run: number;
}): string {
  const { current, fragments, runs, run } = input;
  const self = runs.find((r) => r.number === run);
  if (!self) throw new Error(`Run ${run} tidak ada di daftar run`);
  const day = wibDate(new Date(self.createdAt));
  const index = runs.filter(
    (r) => r.number <= run && wibDate(new Date(r.createdAt)) === day,
  ).length;
  // Dua digit: urutan versi dibandingkan sebagai teks, jadi 100 akan lebih rendah dari 99.
  if (index > 99) throw new Error('Lebih dari 99 build beta dalam sehari');
  const next = nextVersion(current, bumpFromFragments(fragments), null);
  return `${next}-${day.replaceAll('-', '').slice(2)}-${String(index).padStart(2, '0')}`;
}

if (import.meta.main) {
  const dir = 'desktop/changelog.d';
  const runs = (await Bun.stdin.text())
    .trim()
    .split('\n')
    .map((line) => {
      const [number, createdAt = ''] = line.trim().split(' ');
      return { number: Number(number), createdAt };
    });
  console.log(
    betaVersion({
      current: JSON.parse(readFileSync('desktop/package.json', 'utf8')).version,
      fragments: readdirSync(dir)
        .filter((name) => name.endsWith('.md') && name !== 'README.md')
        .map((name) => readFileSync(join(dir, name), 'utf8')),
      runs,
      run: Number(process.env.RUN),
    }),
  );
}
