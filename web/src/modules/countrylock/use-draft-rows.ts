import type { QcBridge } from '@countrylock/bridge-contract';
import type { PendingEntry } from '@countrylock/pending';
import { normalizeSerial, SERIAL_LIMITS, type SerialInject } from '@shared/serials';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { beginBusy } from '@/app/pwa/busy';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import type { RowRecorder, RowsUpdate, SavedRow, StagingRow } from '@/modules/serial/lib/draft';
import { parseDraftRows } from '@/modules/serial/lib/draft-store';
import { newClientId } from './lib/client-id';
import { injectNeedsRecheck } from './lib/device-records';
import { noteLateInject, noteSavedInject } from './lib/inject-queue';
import {
  buildInjectedRow,
  type InjectedRowInput,
  retargetRow,
  stampTargetEdits,
} from './lib/injected-row';
import { mergePending } from './lib/pending-migration';

/** Pesan galat dari proses utama: awalan "Error invoking remote method ..." milik Electron dibuang. */
function errorText(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : '';
  const marker = ': Error: ';
  const at = message.lastIndexOf(marker);
  const text = at >= 0 ? message.slice(at + marker.length) : message;
  return text === '' ? 'Draft tidak dapat dimuat' : text;
}

/** Jeda simpan untuk perubahan tabel (sama dengan draft web). Hasil inject disimpan seketika. */
export const AUTOSAVE_DELAY_MS = 500;

/**
 * `unsaved` = baris ada di memori tetapi penyimpanan ke proses utama gagal (belum aman): pemanggil JANGAN menganggapnya
 * tercatat. Memanggil ulang dengan `clientId` yang sama mencoba menyimpan lagi (tanpa baris ganda).
 */
export type AddInjectedResult = 'added' | 'duplicate' | 'full' | 'unsaved';

export interface DraftRows {
  status: 'loading' | 'ready' | 'error';
  /** Alasan draft tak termuat (`status: 'error'`); inject diblokir dan draft tersimpan tidak ditimpa. */
  error: string | null;
  rows: StagingRow[];
  /** Penyimpanan terakhir gagal. */
  saveFailed: boolean;
  /** Draft sudah memuat batas baris (`SERIAL_LIMITS.tableRows`): inject baru diblokir. */
  isFull: boolean;
  /** Serial (bentuk web: MAC tanpa pemisah) sudah ada di draft. */
  isRegistered(serial: string): boolean;
  /** Mengganti seluruh tabel (dipakai `RecordPage` mode terkontrol); tersimpan tertunda. */
  replace(next: StagingRow[] | RowsUpdate): void;
  /**
   * Menambah baris hasil inject lalu menyimpannya seketika; serial yang sudah ada tidak digandakan. Hasil `unsaved`
   * (penyimpanan gagal) menjaga peristiwa Multi tetap tertunda di proses utama sampai penyimpanan berhasil.
   */
  addInjected(input: InjectedRowInput): Promise<AddInjectedResult>;
  /**
   * Serial (bentuk web) yang sudah tercatat lebih awal (tahap `verifying`, butir 64) tetapi inject terakhirnya tidak
   * sukses. Diturunkan dari `row.inject`, jadi bertahan sesudah tampilan dimuat ulang.
   */
  needsRecheck: ReadonlySet<string>;
  /** Menempelkan hasil inject ke baris serial itu dan menyimpannya seketika; `false` = belum tersimpan. Serial di luar draft diteruskan ke antrean susulan. */
  recordInject(serial: string, inject: SerialInject): Promise<boolean>;
  /**
   * Menambahkan baris dari draft peramban lama; serial yang sudah ada dilewati. Mengembalikan yang tidak muat, atau
   * `null` bila belum tersimpan (sumbernya jangan dibuang).
   */
  absorb(incoming: StagingRow[]): Promise<StagingRow[] | null>;
  /** Baris yang tersimpan di server: hasil injectnya yang belum terverifikasi terus ditunggu. */
  saved(rows: SavedRow[]): void;
}

/**
 * Pemilik tunggal draft Catat Serial Number di aplikasi desktop (snapshot SQLite lewat `bridge.draft`). Satu pemilik
 * menjaga hasil inject tak saling menimpa dengan penyimpanan tabel. Saat dimuat, entri pending lama dipindahkan ke draft
 * (sekali; gagal di tengah diulang aman karena serial/`clientId` ganda dilewati).
 * `account` = akun masuk saat ini; hanya baris yang BARU dibuat dicap, sehingga baris lama atau tanpa akun tetap
 * `null` dan tidak pernah tercatat atas nama orang yang kemudian menyimpannya.
 */
export function useDraftRows(bridge: QcBridge, account?: () => RowRecorder | null): DraftRows {
  const accountRef = useRef(account);
  accountRef.current = account;
  const [status, setStatus] = useState<DraftRows['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<StagingRow[]>([]);
  const [saveFailed, setSaveFailed] = useState(false);
  // Baris yang gagal tersimpan hanya ada di memori: tampilan tidak boleh dimuat ulang sendiri sampai berhasil.
  useUnsavedChanges(saveFailed);

  const rowsRef = useRef<StagingRow[]>([]);
  const readyRef = useRef(false);
  const dirtyRef = useRef(false);
  /** Menandai "sibuk" selama simpan tertunda: aplikasi tak boleh dimulai ulang sebelum suntingan tersimpan. */
  const pendingRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  /** `clientId` baris hasil inject yang belum pernah tersimpan dengan sukses ke proses utama. */
  const unsavedRef = useRef<Set<string>>(new Set());

  const setNow = useCallback((next: StagingRow[]) => {
    rowsRef.current = next;
    setRows(next);
  }, []);

  /** Menyimpan snapshot terkini; penyimpanan berurutan. `true` bila berhasil. Tak menulis sebelum draft termuat. */
  const persist = useCallback((): Promise<boolean> => {
    if (!readyRef.current) return Promise.resolve(false);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    dirtyRef.current = false;
    const release = beginBusy();
    pendingRef.current?.();
    pendingRef.current = null;
    const run = chainRef.current.then(async () => {
      // Snapshot dibaca saat gilirannya tiba: penyimpanan yang mengantre di belakang yang lambat selalu menulis keadaan
      // terbaru, bukan keadaan saat dipanggil.
      const snapshot = rowsRef.current;
      try {
        await bridge.draft.save(snapshot);
        for (const row of snapshot) unsavedRef.current.delete(row.clientId);
        if (mountedRef.current) setSaveFailed(false);
        return true;
      } catch {
        if (mountedRef.current) setSaveFailed(true);
        return false;
      }
    });
    chainRef.current = run;
    void run.finally(release);
    return run;
  }, [bridge]);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    void (async () => {
      let loaded: StagingRow[];
      try {
        loaded = parseDraftRows(await bridge.draft.load());
      } catch (cause) {
        if (!alive) return;
        setError(errorText(cause));
        setStatus('error');
        return;
      }
      let next = loaded;
      let absorbed: PendingEntry[] = [];
      try {
        const merged = mergePending(loaded, await bridge.pending.list(), newClientId);
        next = merged.rows;
        absorbed = merged.absorbed;
      } catch {
        // Pending tak terbaca: dilewati, dicoba lagi pada pemuatan berikutnya.
      }
      if (!alive) return;
      next = next.map((row) => (row.recorder === undefined ? { ...row, recorder: null } : row));
      setNow(next);
      readyRef.current = true;
      setStatus('ready');
      if (absorbed.length === 0) return;
      // Entri pending baru dihapus setelah snapshot draft tersimpan; gagal = pending tetap dan diulang aman nanti.
      if (!(await persist())) return;
      for (const entry of absorbed) {
        try {
          await bridge.pending.remove(entry.serial);
        } catch {
          // Tersisa di pending: dilewati karena serialnya sudah ada di draft.
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [bridge, persist, setNow]);

  // Keluar dari halaman: perubahan yang belum tersimpan (jeda 500 ms) disimpan seketika.
  useEffect(
    () => () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (dirtyRef.current && readyRef.current) {
        dirtyRef.current = false;
        // Lewat rantai (bukan langsung): penyimpanan yang masih mengantre tak boleh menimpa suntingan terakhir ini.
        chainRef.current = chainRef.current
          .then(() => bridge.draft.save(rowsRef.current))
          .catch(() => undefined);
      }
      const release = pendingRef.current;
      pendingRef.current = null;
      if (release) void chainRef.current.finally(release);
    },
    [bridge],
  );

  const replace = useCallback(
    (change: StagingRow[] | RowsUpdate) => {
      if (!readyRef.current) return;
      const edited = typeof change === 'function' ? change(rowsRef.current) : change;
      if (edited === rowsRef.current) return;
      const known = new Set(rowsRef.current.map((row) => row.clientId));
      // Dibaca paling banyak sekali per `replace`: akun tersimpan dipulihkan dari `localStorage`.
      let account: RowRecorder | null | undefined;
      const changed = edited.map((row) => {
        if (row.recorder !== undefined || known.has(row.clientId)) return row;
        if (account === undefined) account = accountRef.current?.() ?? null;
        return { ...row, recorder: account };
      });
      const next = stampTargetEdits(rowsRef.current, changed, new Date().toISOString());
      setNow(next);
      dirtyRef.current = true;
      pendingRef.current ??= beginBusy();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void persist(), AUTOSAVE_DELAY_MS);
    },
    [persist, setNow],
  );

  const isRegistered = useCallback((serial: string) => {
    const key = normalizeSerial(serial);
    return rowsRef.current.some((row) => row.serial === key);
  }, []);

  const recordInject = useCallback(
    async (serial: string, inject: SerialInject): Promise<boolean> => {
      const key = normalizeSerial(serial);
      if (!readyRef.current) return true;
      const matches = rowsRef.current.filter((row) => row.serial === key);
      // SN yang sudah tersimpan tetap menerima hasil baru, walau barisnya di draft nanti dihapus (yang tak ditunggu diabaikan).
      noteLateInject(key, inject);
      if (matches.length === 0) return true;
      setNow(rowsRef.current.map((row) => (row.serial === key ? { ...row, inject } : row)));
      return persist();
    },
    [persist, setNow],
  );

  const saved = useCallback((list: SavedRow[]) => {
    for (const { row, mayDiffer } of list) {
      if (row.source === 'countrylock' || row.inject) {
        noteSavedInject(row.serial, row.inject, mayDiffer, row.recorder?.proof);
      }
    }
  }, []);

  const addInjected = useCallback(
    async (input: InjectedRowInput): Promise<AddInjectedResult> => {
      if (!readyRef.current) throw new Error('Draft belum siap');
      const current = rowsRef.current;
      // Peristiwa Multi yang dikirim ulang (muat ulang renderer atau percobaan ulang) membawa `clientId` yang sama.
      // Yang membawa hasil inject diteruskan ke bawah: hasil pada baris itu mungkin belum ada atau lebih lama.
      if (
        input.clientId !== undefined &&
        current.some((row) => row.clientId === input.clientId) &&
        (input.inject === undefined || !isRegistered(input.serial))
      ) {
        // Baris sudah di memori tetapi belum tersimpan: coba simpan lagi; aman di-ack hanya bila berhasil.
        if (unsavedRef.current.has(input.clientId)) {
          return (await persist()) ? 'duplicate' : 'unsaved';
        }
        return 'duplicate';
      }
      if (isRegistered(input.serial)) {
        // Inject ulang serial yang sudah ada di draft: hasil terbarunya tetap dicatat pada baris itu.
        const key = normalizeSerial(input.serial);
        const row = current.find((entry) => entry.serial === key);
        if (!row) return 'duplicate';
        const known = row.inject;
        const { inject } = input;
        // Target ikut percobaan terbaru selama baris belum sukses. Percobaan yang sama (tahap verifikasi lalu hasil
        // akhirnya) atau peristiwa lama yang diputar ulang tidak menimpa pilihan atau suntingan sesudahnya.
        const id = input.clientId;
        const at = inject?.at ?? new Date().toISOString();
        const newer =
          (id === undefined || (id !== row.clientId && id !== row.injectTarget?.id)) &&
          Date.parse(at) > Date.parse(row.injectTarget?.at ?? row.capturedAt);
        // Percobaan dicatat juga pada baris sukses: sesudah hasilnya turun, putaran ulang peristiwa yang sama tidak
        // boleh terbaca sebagai percobaan baru.
        if (newer) {
          const next: StagingRow = {
            ...(known?.outcome === 'success' ? row : retargetRow(row, input)),
            ...(id === undefined ? {} : { injectTarget: { id, at } }),
          };
          setNow(current.map((entry) => (entry === row ? next : entry)));
        }
        // Hasil yang lebih lama diabaikan; hasil sukses juga tidak diturunkan oleh yang berwaktu sama. Waktu yang sama
        // selain itu = percobaan ulang peristiwa yang tadi gagal tersimpan: harus benar-benar disimpan dulu.
        const stale =
          inject !== undefined &&
          known !== undefined &&
          (Date.parse(known.at) > Date.parse(inject.at) ||
            (known.outcome === 'success' &&
              inject.outcome !== 'success' &&
              known.at === inject.at));
        if (!inject || stale) return !newer || (await persist()) ? 'duplicate' : 'unsaved';
        return (await recordInject(input.serial, inject)) ? 'duplicate' : 'unsaved';
      }
      if (current.length >= SERIAL_LIMITS.tableRows) return 'full';
      const row: StagingRow = {
        ...buildInjectedRow(input, { clientId: input.clientId ?? newClientId(), now: new Date() }),
        recorder: accountRef.current?.() ?? null,
      };
      unsavedRef.current.add(row.clientId);
      // SN yang pernah tersimpan lalu di-inject ulang: baris barunya boleh dihapus tanpa menghilangkan hasilnya.
      if (input.inject) noteLateInject(row.serial, input.inject);
      setNow([...current, row]);
      return (await persist()) ? 'added' : 'unsaved';
    },
    [isRegistered, persist, recordInject, setNow],
  );

  const absorb = useCallback(
    async (incoming: StagingRow[]) => {
      if (!readyRef.current) return null;
      const known = new Set(rowsRef.current.flatMap((row) => [row.serial, row.serial2]));
      known.delete(undefined);
      known.delete('');
      const fresh = incoming.filter((row) => !known.has(row.serial) && !known.has(row.serial2));
      const room = SERIAL_LIMITS.tableRows - rowsRef.current.length;
      setNow([...rowsRef.current, ...fresh.slice(0, room)]);
      return (await persist()) ? fresh.slice(room) : null;
    },
    [persist, setNow],
  );

  const needsRecheck = useMemo(
    () => new Set(rows.filter((row) => injectNeedsRecheck(row.inject)).map((row) => row.serial)),
    [rows],
  );

  return {
    status,
    error,
    rows,
    saveFailed,
    isFull: rows.length >= SERIAL_LIMITS.tableRows,
    isRegistered,
    replace,
    addInjected,
    absorb,
    needsRecheck,
    recordInject,
    saved,
  };
}
