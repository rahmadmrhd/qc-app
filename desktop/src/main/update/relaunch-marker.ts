// Penanda "jalankan tersembunyi" (spek 2026-12-30): ditulis sebelum pasang saat jendela ditutup, dibaca SEKALI saat mulai
// berikutnya. Basi atau rusak = diabaikan (jendela tampil seperti biasa).
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

export const RELAUNCH_MARKER_MAX_MS = 15 * 60 * 1000;

export function writeRelaunchMarker(file: string, now = Date.now()): boolean {
  try {
    writeFileSync(file, JSON.stringify({ at: now }));
    return true;
  } catch {
    return false;
  }
}

export function clearRelaunchMarker(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // Tertinggal pun basi sendiri setelah 15 menit.
  }
}

export function consumeRelaunchMarker(file: string, now = Date.now()): boolean {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  clearRelaunchMarker(file);
  try {
    const { at } = JSON.parse(text) as { at?: unknown };
    return typeof at === 'number' && now >= at && now - at <= RELAUNCH_MARKER_MAX_MS;
  } catch {
    return false;
  }
}
