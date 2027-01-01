// Draft Catat Serial peramban, satu rekaman per akun. Basis data tersendiri (bukan `qc-device`) karena tidak dibuang saat
// keluar. Tidak pernah melempar: yang gagal jatuh ke localStorage di `draft-store.ts`.

import type { SerialRecordMode } from '@shared/serials';

const DB_NAME = 'qc-serial-draft';
const STORE = 'drafts';
const OPEN_TIMEOUT_MS = 3000;

export interface DraftRecord {
  owner: string;
  rows: unknown[];
  mode: SerialRecordMode;
  savedAt: string;
}

export const hasDraftDb = (): boolean => typeof indexedDB !== 'undefined';

let opening: Promise<IDBDatabase | null> | null = null;

export function resetDraftDbForTests(): void {
  opening = null;
}

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    let done = false;
    const finish = (db: IDBDatabase | null) => {
      if (done) {
        db?.close();
        return;
      }
      done = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), OPEN_TIMEOUT_MS);
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'owner' });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        db.onclose = () => {
          opening = null;
        };
        finish(db);
      };
      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
  const current = opening;
  // Gagal dibuka tidak diingat: panggilan berikutnya mencoba lagi.
  void current.then((db) => {
    if (!db && opening === current) opening = null;
  });
  return current;
}

/** `null` = transaksi gagal atau basis data tak tersedia. */
async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<{ value: T } | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve({ value: request.result });
      transaction.onerror = () => resolve(null);
      transaction.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** `null` = belum ada rekaman; `undefined` = tidak dapat dibaca (jangan disamakan dengan kosong). */
export async function readDraftRecord(owner: string): Promise<DraftRecord | null | undefined> {
  const result = await run('readonly', (store) => store.get(owner));
  return result ? ((result.value as DraftRecord | undefined) ?? null) : undefined;
}

export async function writeDraftRecord(record: DraftRecord): Promise<boolean> {
  return (await run('readwrite', (store) => store.put(record))) !== null;
}

export async function deleteDraftRecord(owner: string): Promise<boolean> {
  return (await run('readwrite', (store) => store.delete(owner))) !== null;
}
