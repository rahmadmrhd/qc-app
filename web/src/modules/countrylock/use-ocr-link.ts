// Sisi komputer sambungan OCR ponsel (spek §6): membuka aliran selama saklar OCR menyala, mengirim potret antrean
// ke ponsel, dan menjalankan perintah ponsel. Sandi hanya ada di memori: tidak disimpan, dicatat, atau masuk cache
// TanStack (karena itu `api()` dipanggil langsung, bukan lewat mutasi).

import { OCR_LINK_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { QcBridge } from '@countrylock/bridge-contract';
import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import { type LabelFormat, labelFormatProblem } from '@countrylock/ocr/label-format';
import {
  fitSnapshot,
  type OcrCommand,
  type OcrReplyResult,
  type OcrSnapshot,
  parseOcrCommand,
} from '@shared/ocr-link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { connectSse } from '@/lib/sse-fetch';
import type { CredentialRow } from './use-credentials';

/** Potret digabung: paling banyak 5 kiriman/detik, menyisakan jatah 20/detik untuk balasan. */
export const PUBLISH_INTERVAL_MS = 200;
const PUBLISH_RETRY_MS = 1_000;
const MEMO_MAX = 500;
/** Permintaan potret yang menggantung tak boleh menahan potret berikutnya. */
let publishSeq = 0;
const SEND_TIMEOUT_MS = 10_000;
// Per komputer dan id perintah, tingkat modul: bertahan lintas sambung ulang, "Putuskan", dan pindah halaman.
const processed = new Map<string, Promise<OcrReplyResult>>();

export function supportsOcrLink(bridge: QcBridge | null): bridge is QcBridge {
  return bridge !== null && bridge.version >= OCR_LINK_BRIDGE_VERSION && !!bridge.ocrLink;
}

export function toOcrRows(rows: readonly CredentialRow[]): OcrSnapshot['rows'] {
  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    password: row.password,
    source: row.source ?? 'manual',
    state: row.state ?? 'waiting',
    ...(row.altIndex !== undefined && { altIndex: row.altIndex }),
    ...(row.altTotal !== undefined && { altTotal: row.altTotal }),
    ...(row.original !== undefined && { original: row.original }),
    ...(row.serial !== undefined && { serial: row.serial }),
  }));
}

export interface UseOcrLinkOptions {
  bridge: QcBridge;
  /** Jembatan >= 33, saklar OCR menyala, sudah masuk, dan berizin `countrylock: view`. */
  enabled: boolean;
  snapshot: Omit<OcrSnapshot, 'session' | 'more'>;
  addScan(entry: ScanEntry): Promise<ScanOutcome>;
  /** Ketikan manual dari ponsel: tanpa alternatif huruf mirip (spek §5). */
  add(c: { username: string; password: string }): Promise<void>;
  update(id: number, c: { username: string; password: string }): Promise<void>;
  remove(id: number): Promise<void>;
  onFormat(format: LabelFormat): void;
  onCamera(open: boolean): void;
}

export interface UseOcrLink {
  /** Aliran komputer tersambung ke server (syarat membuat kode QR). */
  ready: boolean;
  /** Ditolak karena akun ini sudah membuka batas komputer. */
  limited: boolean;
  connected: boolean;
  /** Naik tiap ponsel bergabung, juga ponsel pengganti (server tak mengirim `phone-left` untuk yang lama). */
  joins: number;
  /** Kamera ponsel sedang terbuka. */
  reading: boolean;
  createCode(): Promise<string>;
  /** "Putuskan ponsel": epoch baru, bukti lama tak berlaku. */
  disconnect(): Promise<void>;
}

export function useOcrLink(options: UseOcrLinkOptions): UseOcrLink {
  const { bridge, enabled } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [ready, setReady] = useState(false);
  const [limited, setLimited] = useState(false);
  const [connected, setConnected] = useState(false);
  const [reading, setReading] = useState(false);
  const [joins, setJoins] = useState(0);
  const [epochRev, setEpochRev] = useState(0);
  const computerRef = useRef<string | null>(null);
  const publishRef = useRef<() => void>(() => {});
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const body = JSON.stringify(options.snapshot);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `epochRev` sengaja menyambung ulang
  useEffect(() => {
    if (!enabled || !bridge.ocrLink) return;
    const controller = new AbortController();
    const { signal } = controller;
    let joined = false;
    let dirty = false;
    let sending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    void (async () => {
      const identity = await bridge.ocrLink?.identity();
      if (!identity || signal.aborted) return;
      const { computerId, name, epoch, session } = identity;
      computerRef.current = computerId;

      const schedule = (ms: number) => {
        if (timer !== undefined || sending || signal.aborted) return;
        timer = setTimeout(() => void flush(), ms);
      };
      const flush = async () => {
        timer = undefined;
        if (!dirty || !joined || signal.aborted) return;
        dirty = false;
        sending = true;
        let wait = PUBLISH_INTERVAL_MS;
        try {
          publishSeq = Math.max(Date.now(), publishSeq + 1);
          await api(
            'ocrLink.publish',
            {
              computerId,
              seq: publishSeq,
              snapshot: fitSnapshot({ ...optionsRef.current.snapshot, session, more: 0 }),
            },
            { signal: AbortSignal.timeout(SEND_TIMEOUT_MS) },
          );
        } catch (error) {
          // Hanya galat sementara yang diulang. Ponsel pergi (404) atau potret ditolak: tunggu perubahan berikutnya.
          if (!(error instanceof ApiError) || error.status === 429 || error.status >= 500) {
            dirty = true;
            wait = PUBLISH_RETRY_MS;
          }
        }
        sending = false;
        if (dirty) schedule(wait);
      };
      publishRef.current = () => {
        dirty = true;
        schedule(PUBLISH_INTERVAL_MS);
      };

      const run = async (command: OcrCommand): Promise<OcrReplyResult> => {
        const current = optionsRef.current;
        switch (command.type) {
          case 'add': {
            if (command.manual) {
              // `add` menghapus ingatan penolakan dan mencoba ulang di semua perangkat Multi.
              const rows = (await current.bridge.credentials.list()).filter(
                (row) => row.username === command.username,
              );
              // Password utama yang persis sama didahulukan dari riwayat baris lain.
              const same = rows.find((row) => row.password === command.password);
              if (same) {
                const rejected =
                  same.state === 'rejected' ||
                  (same.state !== 'success' && same.rejected?.includes(command.password));
                return rejected ? 'already-rejected' : 'exists';
              }
              // `original` = password yang ditolak sebelum alternatifnya berhasil.
              const tried = rows.some(
                (row) =>
                  row.original === command.password || row.rejected?.includes(command.password),
              );
              if (tried) return 'already-rejected';
              await current.add({ username: command.username, password: command.password });
              return 'ok';
            }
            const outcome = await current.addScan({
              username: command.username,
              password: command.password,
              seen: command.seen,
              charset: command.charset,
              source: 'ocr-phone',
            });
            return outcome === 'added' || outcome === 'replaced' ? 'ok' : outcome;
          }
          case 'update':
          case 'remove': {
            // Nomor baris dipakai ulang sesudah aplikasi dibuka ulang: sesi lama ditolak.
            if (command.session !== session) return 'stale';
            try {
              if (command.type === 'remove') await current.remove(command.rowId);
              else {
                await current.update(command.rowId, {
                  username: command.username,
                  password: command.password,
                });
              }
              return 'ok';
            } catch {
              return 'stale';
            }
          }
          case 'format': {
            if (command.brandId !== current.snapshot.brandId) return 'stale';
            const format = {
              username: command.username,
              password: command.password,
              charset: command.charset,
            };
            if (labelFormatProblem(format) !== null) return 'invalid';
            current.onFormat(format);
            return 'ok';
          }
          case 'camera':
            setReading(command.open);
            current.onCamera(command.open);
            return 'ok';
        }
      };

      const handle = (raw: unknown) => {
        const command = parseOcrCommand(raw);
        if (!command) return;
        const key = `${computerId}\n${command.id}`;
        let result = processed.get(key);
        if (!result) {
          // Berurutan, dan dicatat sebelum selesai agar kiriman ulang tak menjalankannya lagi.
          result = queueRef.current.then(() => run(command)).catch((): OcrReplyResult => 'invalid');
          queueRef.current = result;
          processed.set(key, result);
          if (processed.size > MEMO_MAX) processed.delete(processed.keys().next().value as string);
        }
        void result.then((value) =>
          // Balasan yang hilang diminta lagi oleh ponsel dengan id yang sama.
          api('ocrLink.reply', { computerId, commandId: command.id, result: value }).catch(
            () => undefined,
          ),
        );
      };

      const drop = () => {
        joined = false;
        setConnected(false);
        setReading(false);
      };
      const query = new URLSearchParams({ computerId, name, epoch });
      await connectSse({
        url: `/api/v1/ocr-link/computer-stream?${query}`,
        signal,
        onEvent: (event, data) => {
          if (event === 'ready') {
            setReady(true);
            setLimited(false);
          } else if (event === 'phone-joined') {
            joined = true;
            setConnected(true);
            setReading(false);
            setJoins((n) => n + 1);
            publishRef.current();
          } else if (event === 'phone-left') drop();
          else if (event === 'command') handle(data);
        },
        onDisconnect: (status) => {
          setLimited(status === 429);
          setReady(false);
          drop();
        },
      });
    })().catch(() => undefined);

    return () => {
      controller.abort();
      clearTimeout(timer);
      publishRef.current = () => {};
      computerRef.current = null;
      setReady(false);
      setLimited(false);
      setConnected(false);
      setReading(false);
    };
  }, [bridge, enabled, epochRev]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: kirim potret tiap isinya berubah
  useEffect(() => publishRef.current(), [body]);

  const createCode = useCallback(async () => {
    const computerId = computerRef.current;
    if (computerId === null) throw new Error('Komputer belum tersambung ke server.');
    return (await api('ocrLink.code', { computerId })).code;
  }, []);

  const disconnect = useCallback(async () => {
    await bridge.ocrLink?.rotate();
    setEpochRev((rev) => rev + 1);
  }, [bridge]);

  return { ready, limited, connected, joins, reading, createCode, disconnect };
}
