// Ganti Merk di Mode Tunggal (keputusan pemilik 2026-12-23, menggantikan blokir K2 spek fase 6). Panel kontrol adalah acuan
// dan port perangkat di router mengikuti Merk-nya. Router terbaca: operator menyetujui dulu, dan gagal = Merk tetap. Router
// tidak terbaca: Merk langsung berganti dan port dipindahkan otomatis begitu router terbaca lagi.

import type {
  NetworkStatus,
  QcBridge,
  RotationResult,
  RotationStatus,
  RouterStatus,
} from '@countrylock/bridge-contract';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { ProfileChoice } from './lib/bundle-profile';
import { supportsBrandMove, type UseRouterRotation } from './use-router-rotation';

const RETRY_MS = 5_000;

type Failure = Extract<RotationResult, { ok: false }>['outcome'];

const FAILURE_REASON: Record<Failure, string> = {
  busy: 'Router sedang dipakai proses lain. Coba lagi setelah selesai.',
  unreachable: 'Router tidak bisa dibaca. Cek koneksi dan baris Interface, lalu coba lagi.',
  'verify-failed': 'Port gagal dipindahkan. Cek baris Interface sebelum lanjut.',
};

/**
 * Percobaan berkala mengirim sandi router ke alamatnya, jadi ditahan selama jaringan komputer belum sesuai (perangkat
 * lain bisa memakai alamat itu, termasuk konflik) atau sandinya ditolak.
 */
export function followHeld(
  network: Pick<NetworkStatus, 'held'> | null,
  routerVerdict: RouterStatus['verdict']['kind'] | null,
): boolean {
  return (network !== null && network.held !== null) || routerVerdict === 'auth-failed';
}

/** Hanya nomor seri yang membuktikan router yang sama; kunci cadangan (`ib:` nama + model) bisa kembar. */
const hasSerial = (routerKey: string | null) => routerKey?.startsWith('sn:') === true;

/** Letak port perangkat saat ini, dilihat dari Merk tujuan. */
type Survey =
  | { kind: 'unreadable' }
  | { kind: 'occupied'; port: string }
  | { kind: 'found'; from: ProfileChoice; port: string; routerKey: string }
  | { kind: 'half'; from: ProfileChoice }
  | { kind: 'ambiguous' }
  /** Tak ada port di bridge mana pun; `lost` = port yang terlepas saat pemindahan sebelumnya terputus. */
  | { kind: 'none'; lost: string | null };

async function survey(
  bridge: QcBridge,
  choices: readonly ProfileChoice[],
  to: ProfileChoice,
  preferred: string | null,
): Promise<Survey> {
  const others = choices.filter(
    (c, i) =>
      c.bridge !== to.bridge &&
      c.bridge !== '' &&
      choices.findIndex((o) => o.bridge === c.bridge) === i,
  );
  const read = (id: string) => bridge.routerRotation.status(id).catch(() => null);
  // Tujuan dibaca sendiri dulu: router yang tidak menjawab cukup dicoba sekali, bukan sekali per bridge.
  const target = await read(to.brandId);
  if (target?.activePort) return { kind: 'occupied', port: target.activePort };
  // Bridge kosong terbaca 'diverged'; selain itu router atau port komputer tidak terbaca (`status()`).
  const unreadable = (s: RotationStatus | null | undefined) =>
    !s || (s.activePort === null && s.drift !== 'diverged');
  if (unreadable(target)) return { kind: 'unreadable' };
  const rest = await Promise.all(others.map((c) => read(c.brandId)));
  if (rest.some(unreadable)) return { kind: 'unreadable' };

  const holders = others.flatMap((from, i) => {
    const port = rest[i]?.activePort;
    return port ? [{ from, port, half: rest[i]?.drift === 'half' }] : [];
  });
  const holder =
    holders.find((h) => h.from.bridge === preferred) ?? (holders.length === 1 ? holders[0] : null);
  if (holder) {
    return holder.half
      ? { kind: 'half', from: holder.from }
      : { kind: 'found', from: holder.from, port: holder.port, routerKey: target?.routerKey ?? '' };
  }
  if (holders.length > 1) return { kind: 'ambiguous' };
  return { kind: 'none', lost: rest.find((s) => s?.journal)?.journal?.to ?? null };
}

interface Move {
  /** Merk di panel saat ditanya; berbeda dari `from` bila port ditemukan di bridge Merk lain. */
  current: string | null;
  from: ProfileChoice;
  to: ProfileChoice;
  port: string;
  routerKey: string;
  /** Router yang terhubung bukan router yang dipakai saat Merk diganti (SN berbeda). */
  otherRouter?: boolean;
}

/** Router belum terbaca saat Merk diganti: port masih harus menyusul ke `bridge`. */
interface Pending {
  bridge: string;
  /** Bridge Merk sebelumnya; didahulukan bila lebih dari satu bridge punya port. */
  preferred: string | null;
  /** SN router yang dipakai saat Merk diganti; `null` = belum pernah terbaca. */
  routerKey: string | null;
}

export function useBrandSwitch({
  bridge,
  rotation,
  brandId,
  choices,
  disabled,
  held,
  select,
}: {
  bridge: QcBridge;
  rotation: Pick<UseRouterRotation, 'moveTo' | 'reload' | 'status'>;
  brandId: string | null;
  choices: readonly ProfileChoice[];
  /** Inject berjalan atau mode Multi: permintaan dan dialog gugur, pemindahan yang menunggu ditunda. */
  disabled: boolean;
  /** Lihat `followHeld`. */
  held: boolean;
  select(brandId: string): void;
}): {
  request(brandId: string): Promise<void>;
  checking: boolean;
  following: boolean;
  dialog: ReactNode;
} {
  const [move, setMove] = useState<Move | null>(null);
  /** Router sedang dibaca; field Merk dikunci supaya hanya ada satu permintaan pada satu waktu. */
  const [checking, setChecking] = useState(false);
  /** Terbuka lewat `following`: port masih menunggu router, jangan muat ulang tampilan. */
  const [pending, setPending] = useState<Pending | null>(null);
  /** SN router terakhir yang terbaca; status router yang terputus kosong, jadi nilainya disimpan di sini. */
  const seenKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (rotation.status?.routerKey) seenKeyRef.current = rotation.status.routerKey;
  }, [rotation.status]);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  // Yang disetujui operator harus sama dengan yang ditulis: bundel atau Merk yang berubah menutup dialog.
  const same = (choice: ProfileChoice) =>
    choices.some((c) => c.brandId === choice.brandId && c.bridge === choice.bridge);
  const stale =
    move !== null && (disabled || brandId !== move.current || !same(move.from) || !same(move.to));
  useEffect(() => {
    if (stale) setMove(null);
  }, [stale]);

  const fail = (title: string, outcome: Failure) =>
    toast.error(title, { description: FAILURE_REASON[outcome] });
  const askInterface = (from: ProfileChoice, to: ProfileChoice) =>
    toast.error(`Pilih satu Interface dulu untuk ${from.name}`, {
      description: `Bridge ${from.bridge} punya lebih dari satu port perangkat. Pilih Merk ${from.name}, satu Interface, lalu Merk ${to.name}.`,
    });
  const warnAmbiguous = () =>
    toast.warning('Port di router tidak dipindahkan', {
      description: 'Lebih dari satu bridge punya port perangkat. Atur portnya di router.',
    });

  const warnLost = (port: string) =>
    toast.error(`Port ${port} terlepas dari bridge router`, {
      description: `Centang ${port} di daftar kandidat pada baris Interface, lalu pilih port itu.`,
    });

  const announceFollow = (to: ProfileChoice) =>
    toast.info('Router belum terbaca', {
      description: `Port perangkat dipindahkan otomatis ke bridge ${to.name} begitu router terbaca.`,
    });

  const request = async (nextId: string) => {
    const from = choices.find((choice) => choice.brandId === brandId);
    const to = choices.find((choice) => choice.brandId === nextId);
    if (!to || from?.bridge === to.bridge || !supportsBrandMove(bridge)) {
      select(nextId);
      return;
    }
    // Merk diganti lagi sebelum port sempat menyusul: port masih di bridge Merk yang paling awal.
    const previous = pending !== null && pending.bridge === from?.bridge ? pending : null;
    const preferred = previous?.preferred ?? from?.bridge ?? null;
    // Dikunci sekarang: SN router pengganti kelak menimpa `seenKeyRef` dan perbandingannya jadi selalu cocok.
    const routerKey = previous ? previous.routerKey : seenKeyRef.current;
    setChecking(true);
    const found = await survey(bridge, choices, to, preferred);
    setChecking(false);
    // Auto Inject bisa mulai selagi router dibaca; Merk tidak boleh berganti di tengah inject.
    if (disabledRef.current) return;
    if (found.kind === 'half') {
      askInterface(found.from, to);
      return;
    }
    if (found.kind === 'found') {
      setMove({ current: brandId, to, ...found });
      return;
    }
    if (found.kind === 'unreadable') {
      announceFollow(to);
    } else if (found.kind === 'occupied') {
      toast.info(`Pasang perangkat ${to.name} di port ${found.port}`, {
        description: `Bridge ${to.bridge} sudah punya port sendiri, jadi router tidak diubah.`,
      });
    } else if (found.kind === 'ambiguous') {
      warnAmbiguous();
    } else if (found.lost) {
      warnLost(found.lost);
    }
    setPending(found.kind === 'unreadable' ? { bridge: to.bridge, preferred, routerKey } : null);
    select(nextId);
  };

  const confirm = async ({ current, from, to, port, routerKey }: Move) => {
    const result = await rotation.moveTo(from.brandId, to.brandId, port, routerKey);
    // Merk di panel sudah benar: memilihnya lagi akan mengosongkan Firmware, jadi cukup baca ulang statusnya.
    const apply = () => (current === to.brandId ? rotation.reload() : select(to.brandId));
    if (result.ok) {
      setPending(null);
      toast.success(`Port ${port} dipindahkan ke bridge ${to.name}`);
      apply();
    } else if (result.outcome === 'unreachable') {
      // Terputus di tengah jalan sama dengan terputus sebelum ditanya: panel berganti, port menyusul.
      setPending({ bridge: to.bridge, preferred: from.bridge, routerKey });
      announceFollow(to);
      apply();
    } else fail(`Port ${port} belum pindah ke bridge ${to.name}`, result.outcome);
  };

  // --- Pemindahan yang menunggu router ----------------------------------------------------------
  const target = choices.find((choice) => choice.brandId === brandId);
  // Dibaca ulang tiap percobaan (dan sesudah `await`): Merk, bundel, dan inject bisa berubah selagi menunggu.
  const waiting =
    pending !== null &&
    target?.bridge === pending.bridge &&
    !disabled &&
    !held &&
    !checking &&
    !move
      ? { pending, target }
      : null;
  const waitingRef = useRef(waiting);
  waitingRef.current = waiting;
  // Halaman ditutup selagi router dibaca: percobaan yang tersisa tidak boleh menulis.
  useEffect(
    () => () => {
      waitingRef.current = null;
    },
    [],
  );

  const follow = async () => {
    const now = waitingRef.current;
    if (!now) return;
    const found = await survey(bridge, choices, now.target, now.pending.preferred);
    if (waitingRef.current?.pending !== now.pending || found.kind === 'unreadable') return;
    const { preferred, routerKey } = now.pending;
    if (
      found.kind === 'found' &&
      (found.from.bridge !== preferred || !hasSerial(routerKey) || found.routerKey !== routerKey)
    ) {
      // Bukan port atau bukan router yang ditinggalkan operator: jangan dipindah tanpa bertanya.
      const otherRouter =
        hasSerial(routerKey) && hasSerial(found.routerKey) && found.routerKey !== routerKey;
      setMove({ current: now.target.brandId, to: now.target, otherRouter, ...found });
    } else if (found.kind === 'found') {
      const result = await rotation.moveTo(
        found.from.brandId,
        now.target.brandId,
        found.port,
        found.routerKey,
      );
      // Sibuk atau terputus lagi: percobaan berikutnya membaca ulang router dari awal.
      if (!result.ok && result.outcome !== 'verify-failed') return;
      if (result.ok) toast.success(`Port ${found.port} dipindahkan ke bridge ${now.target.name}`);
      else fail(`Port ${found.port} belum pindah ke bridge ${now.target.name}`, result.outcome);
    } else if (found.kind === 'half') askInterface(found.from, now.target);
    else if (found.kind === 'ambiguous') warnAmbiguous();
    else if (found.kind === 'none' && found.lost) warnLost(found.lost);
    setPending((latest) => (latest === now.pending ? null : latest));
    rotation.reload();
  };
  const followRef = useRef(follow);
  followRef.current = follow;

  const isWaiting = waiting !== null;
  useEffect(() => {
    if (!isWaiting) return;
    let running = false;
    const timer = setInterval(() => {
      if (running) return;
      running = true;
      void followRef.current().finally(() => {
        running = false;
      });
    }, RETRY_MS);
    return () => clearInterval(timer);
  }, [isWaiting]);

  /** Merk di panel sudah benar; yang ditanyakan hanya portnya. */
  const followsPanel = move !== null && move.current === move.to.brandId;
  const dialog = (
    <AlertDialog open={move !== null && !stale} onOpenChange={(open) => !open && setMove(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {followsPanel
              ? `Pindahkan port ke bridge ${move?.to.name}?`
              : `Ganti Merk ke ${move?.to.name}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {move?.otherRouter
              ? 'Router yang terhubung bukan yang tadi (nomor serinya berbeda). '
              : ''}
            Port {move?.port} di router akan dipindahkan dari bridge {move?.from.bridge} ke{' '}
            {move?.to.bridge}. Koneksi perangkat di port itu terputus sebentar.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <AlertDialogAction onClick={() => move && void confirm(move)}>
            {followsPanel ? 'Pindahkan port' : 'Pindahkan dan ganti Merk'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    request,
    checking,
    following: pending !== null && target?.bridge === pending.bridge,
    dialog,
  };
}
