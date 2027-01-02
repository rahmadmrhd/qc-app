// Sisi ponsel sambungan OCR (spek §3.2, §6): mendengarkan aliran komputer terpilih dan mengirim perintah.
// Potret antrean dan perintah tertunda (berisi sandi) hanya di memori halaman ini; `localStorage` hanya memuat
// id komputer, nama, dan bukti sambungan.

import {
  OCR_LINK_PROOF_HEADER,
  type OcrCommand,
  type OcrReplyResult,
  type OcrSnapshot,
  parseOcrCommand,
  parseOcrSnapshot,
} from '@shared/ocr-link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { connectSse } from '@/lib/sse-fetch';
import { newUuid } from '@/lib/uuid';
import { getSession } from '@/modules/auth/session';

export const PHONE_TARGET_KEY = 'qc.ocr-link.computer';
/** Perintah tanpa balasan selama ini dikirim ulang dengan id yang sama. */
export const RESEND_MS = 3_000;
const PUMP_MS = 1_000;
/** Permintaan yang menggantung (ganti jaringan) tak boleh menahan antrean kirim. */
const SEND_TIMEOUT_MS = 10_000;

export interface PhoneTarget {
  computerId: string;
  name: string;
  /** Berganti bila komputer memutus; server menolak yang lama (juga akun sendiri). */
  linkId?: string;
  /** Hanya dari QR; komputer milik akun sendiri tak memerlukannya. */
  proof?: string;
}

export type PhoneLinkStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'limit'
  | 'lost'
  | 'replaced'
  | 'denied'
  | 'idle';

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;
export type PhoneCommand = Distribute<OcrCommand>;

const REPLY_TEXT: Record<OcrReplyResult, string> = {
  ok: 'Diterima komputer',
  exists: 'Sudah ada di antrean',
  'already-rejected': 'Sudah dicoba, ditolak',
  stale: 'Ditolak: baris sedang dipakai atau antrean di komputer sudah berubah, coba lagi',
  invalid: 'Ditolak komputer: isi tidak valid',
};

const CLAIM_EXPIRED = 'Kode habis, scan QR lagi.';

/** Dipanggil saat keluar akun: akun berikutnya di ponsel yang sama tak mewarisi komputer tersimpan. */
export function forgetPhoneTarget(): void {
  saveTarget(null);
}

function loadTarget(): PhoneTarget | null {
  try {
    const raw = JSON.parse(localStorage.getItem(PHONE_TARGET_KEY) ?? 'null') as
      | (PhoneTarget & { owner?: string })
      | null;
    if (typeof raw?.computerId !== 'string' || typeof raw.name !== 'string') return null;
    // Milik akun lain (sesi habis lalu akun berbeda masuk): jangan tampilkan.
    if ((raw.owner ?? null) !== getSession().email) return null;
    return {
      computerId: raw.computerId,
      name: raw.name,
      ...(typeof raw.linkId === 'string' && { linkId: raw.linkId }),
      ...(typeof raw.proof === 'string' && { proof: raw.proof }),
    };
  } catch {
    return null;
  }
}

function saveTarget(target: PhoneTarget | null): void {
  try {
    const owner = getSession().email ?? undefined;
    if (target) localStorage.setItem(PHONE_TARGET_KEY, JSON.stringify({ ...target, owner }));
    else localStorage.removeItem(PHONE_TARGET_KEY);
  } catch {
    // Penyimpanan diblokir: sambungan tetap berlaku selama halaman terbuka.
  }
}

interface Pending {
  command: OcrCommand;
  sentAt: number;
}

export function usePhoneLink() {
  const [target, setTargetState] = useState<PhoneTarget | null>(loadTarget);
  const [status, setStatus] = useState<PhoneLinkStatus>(target ? 'connecting' : 'idle');
  const [snapshot, setSnapshot] = useState<OcrSnapshot | null>(null);
  const [sending, setSending] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  /** Naik tiap `ready`: tersambung, atau komputer menyambung ulang. */
  const [readies, setReadies] = useState(0);

  const targetRef = useRef(target);
  targetRef.current = target;
  const pendingRef = useRef(new Map<string, Pending>());
  const connectedRef = useRef(false);
  const pumpingRef = useRef(false);

  const clearPending = useCallback(() => {
    pendingRef.current.clear();
    setSending(0);
  }, []);

  // Berurutan, satu kiriman pada satu waktu; gagal sementara menghentikan putaran agar urutan terjaga.
  const pump = useCallback(async () => {
    if (pumpingRef.current) return;
    pumpingRef.current = true;
    try {
      // Map hidup: perintah yang masuk selagi mengirim ikut terkirim di putaran ini.
      for (const [id, item] of pendingRef.current) {
        const to = targetRef.current;
        if (!to || !connectedRef.current) break;
        if (Date.now() - item.sentAt < RESEND_MS) continue;
        item.sentAt = Date.now();
        try {
          await api(
            'ocrLink.command',
            {
              computerId: to.computerId,
              ...(to.proof !== undefined && { proof: to.proof }),
              ...(to.linkId !== undefined && { linkId: to.linkId }),
              command: item.command,
            },
            { signal: AbortSignal.timeout(SEND_TIMEOUT_MS) },
          );
        } catch (cause) {
          const status = cause instanceof ApiError ? cause.status : 0;
          if (status !== 413 && status !== 422) {
            // Belum terkirim: tetap paling depan, agar perintah sesudahnya tak menyalip.
            item.sentAt = 0;
            break;
          }
          pendingRef.current.delete(id);
          setSending(pendingRef.current.size);
          setNotice(REPLY_TEXT.invalid);
        }
      }
    } finally {
      pumpingRef.current = false;
    }
  }, []);

  const send = useCallback(
    (input: PhoneCommand): boolean => {
      const command = parseOcrCommand({ ...input, id: newUuid() });
      if (!command) {
        setNotice('Isi tidak valid');
        return false;
      }
      pendingRef.current.set(command.id, { command, sentAt: 0 });
      setSending(pendingRef.current.size);
      setNotice('');
      void pump();
      return true;
    },
    [pump],
  );

  /** Pasangan ini masih menunggu balasan? (Stiker yang sama terbaca berulang selagi diarahkan.) */
  const isSending = useCallback(
    (username: string, password: string) =>
      [...pendingRef.current.values()].some(
        ({ command }) =>
          command.type === 'add' && command.username === username && command.password === password,
      ),
    [],
  );

  const setTarget = useCallback(
    (next: PhoneTarget | null) => {
      // Perintah tertunda milik komputer lama tak boleh terkirim ke komputer lain.
      if (next?.computerId !== targetRef.current?.computerId) {
        clearPending();
        setSnapshot(null);
      }
      setNotice('');
      setError('');
      saveTarget(next);
      targetRef.current = next;
      setTargetState(next);
      setStatus(next ? 'connecting' : 'idle');
    },
    [clearPending],
  );

  const claim = useCallback(
    async (code: string) => {
      setError('');
      try {
        const { computerId, name, linkId, proof } = await api('ocrLink.claim', { code });
        setTarget({ computerId, name, linkId, proof });
      } catch (cause) {
        const status = cause instanceof ApiError ? cause.status : 0;
        setError(
          status === 404
            ? CLAIM_EXPIRED
            : status === 429
              ? 'Terlalu banyak percobaan, coba lagi nanti.'
              : 'Gagal menyambungkan. Cek koneksi, lalu scan QR lagi.',
        );
      }
    },
    [setTarget],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` sengaja menyambung ulang
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    const stop = (next: PhoneLinkStatus) => {
      connectedRef.current = false;
      setStatus(next);
      controller.abort();
    };
    void connectSse({
      url: `/api/v1/ocr-link/phone-stream?${new URLSearchParams({
        computerId: target.computerId,
        ...(target.linkId !== undefined && { linkId: target.linkId }),
      })}`,
      headers: target.proof === undefined ? {} : { [OCR_LINK_PROOF_HEADER]: target.proof },
      signal: controller.signal,
      onEvent: (event, data) => {
        if (event === 'ready') {
          connectedRef.current = true;
          setStatus('connected');
          setReadies((n) => n + 1);
          // Balasan yang hilang selagi putus diminta lagi seketika.
          for (const item of pendingRef.current.values()) item.sentAt = 0;
          void pump();
        } else if (event === 'snapshot') {
          const next = parseOcrSnapshot(data);
          if (next) setSnapshot(next);
        } else if (event === 'reply') {
          const { commandId, result } = data as { commandId: string; result: OcrReplyResult };
          if (!pendingRef.current.delete(commandId)) return;
          setSending(pendingRef.current.size);
          setNotice(REPLY_TEXT[result] ?? '');
        } else if (event === 'offline') {
          connectedRef.current = false;
          setStatus('reconnecting');
        } else if (event === 'replaced') stop('replaced');
        else if (event === 'disconnected') {
          stop('idle');
          setTarget(null);
          setError('Komputer memutus sambungan. Scan QR lagi bila perlu.');
        }
      },
      onDisconnect: (httpStatus) => {
        if (httpStatus === 401 || httpStatus === 403) stop('denied');
        else {
          connectedRef.current = false;
          // 404 = komputer offline, atau bukti tak berlaku lagi (diputus / lewat 12 jam): tetap dicoba.
          setStatus(httpStatus === 404 ? 'lost' : httpStatus === 429 ? 'limit' : 'reconnecting');
        }
      },
    });
    const timer = setInterval(() => void pump(), PUMP_MS);
    return () => {
      connectedRef.current = false;
      clearInterval(timer);
      controller.abort();
    };
  }, [target, attempt, pump, setTarget]);

  const reconnect = useCallback(() => {
    setStatus('connecting');
    setAttempt((n) => n + 1);
  }, []);

  return {
    target,
    status,
    snapshot,
    readies,
    sending,
    notice,
    error,
    send,
    isSending,
    claim,
    setTarget,
    reconnect,
  };
}
