// Penyimpanan lokal pilihan kandidat interface DAN jurnal transaksi rotasi, SATU berkas SQLite per router
// (dikunci `routerKey` -- string opak, berkas ini tidak tahu dan tidak peduli bentuknya). Pragma mengikuti
// `store/draft-store.ts` (WAL + `busy_timeout`). BEDA dengan `draft-store.ts`: `get()` di sini TIDAK PERNAH
// melempar pada isi tersimpan yang rusak -- gagal TERTUTUP (dikembalikan seolah belum pernah disimpan), karena
// baris rusak di sini bukan alasan untuk menghentikan rotasi (draft Serial Number sengaja melempar supaya
// operator tak kehilangan data tanpa sadar; kandidat/jurnal rotasi boleh dibangun ulang dari nol).
//
// Jurnal (`router_rotation_journal`) HARUS bertahan lewat restart aplikasi (temuan review plan): bila aplikasi
// crash/direstart tepat di tengah transaksi (`add` sukses, `remove` belum), rekonsiliasi (`status`, task 4)
// pada peluncuran BERIKUTNYA harus tetap melihat jurnal itu dan melaporkan drift -- itu sebabnya jurnal hidup
// di sini (disk), bukan variabel di memori proses `rotation-service.ts`.

import { DatabaseSync } from 'node:sqlite';
import type { RotationJournal } from '@countrylock/router';

export interface RotationStore {
  candidates: {
    get(routerKey: string): string[] | null;
    set(routerKey: string, candidates: string[]): void;
  };
  journal: {
    get(routerKey: string): RotationJournal | null;
    set(routerKey: string, journal: RotationJournal): void;
    clear(routerKey: string): void;
  };
  close(): void;
}

const BUSY_TIMEOUT_MS = 5000;

/** Larik string sah: dipakai menjaga `candidates.get` gagal tertutup bila isi tersimpan bukan larik string. */
function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

/** Bentuk `RotationJournal` sah (`types.ts`): dipakai menjaga `journal.get` gagal tertutup. */
function isRotationJournal(value: unknown): value is RotationJournal {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.from === 'string' &&
    typeof record.to === 'string' &&
    typeof record.bridge === 'string' &&
    typeof record.startedAt === 'string'
  );
}

export function openRotationStore(file: string): RotationStore {
  let db: DatabaseSync;
  let opened: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file);
    opened = db;
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = FULL');
    db.exec(`CREATE TABLE IF NOT EXISTS router_interface_candidates (
      router_key TEXT PRIMARY KEY NOT NULL,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS router_rotation_journal (
      router_key TEXT PRIMARY KEY NOT NULL,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  } catch (error) {
    try {
      opened?.close();
    } catch {
      // Sudah tertutup.
    }
    throw new Error(
      `Berkas rotasi rusak atau tidak dapat dibuka: ${(error as Error).message ?? 'galat tak dikenal'}`,
    );
  }

  let closed = false;
  const selectCandidates = db.prepare(
    'SELECT json FROM router_interface_candidates WHERE router_key = ?',
  );
  const upsertCandidates = db.prepare(
    `INSERT INTO router_interface_candidates (router_key, json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(router_key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
  );
  const selectJournal = db.prepare('SELECT json FROM router_rotation_journal WHERE router_key = ?');
  const upsertJournal = db.prepare(
    `INSERT INTO router_rotation_journal (router_key, json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(router_key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
  );
  const deleteJournal = db.prepare('DELETE FROM router_rotation_journal WHERE router_key = ?');

  function parseJson(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }

  return {
    candidates: {
      get(routerKey) {
        const row = selectCandidates.get(routerKey) as unknown as { json: string } | undefined;
        if (!row) return null;
        const parsed = parseJson(row.json);
        return isStringArray(parsed) ? parsed : null;
      },
      set(routerKey, candidates) {
        upsertCandidates.run(routerKey, JSON.stringify(candidates), new Date().toISOString());
      },
    },
    journal: {
      get(routerKey) {
        const row = selectJournal.get(routerKey) as unknown as { json: string } | undefined;
        if (!row) return null;
        const parsed = parseJson(row.json);
        return isRotationJournal(parsed) ? parsed : null;
      },
      set(routerKey, journal) {
        upsertJournal.run(routerKey, JSON.stringify(journal), new Date().toISOString());
      },
      clear(routerKey) {
        deleteJournal.run(routerKey);
      },
    },
    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
