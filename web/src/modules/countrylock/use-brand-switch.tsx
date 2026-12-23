// Ganti Merk di Mode Tunggal (keputusan pemilik 2026-12-23, menggantikan blokir K2 spek fase 6). Panel kontrol adalah acuan
// dan port perangkat di router mengikuti Merk-nya. Router terbaca: operator menyetujui dulu, dan gagal = Merk tetap. Router
// tidak terbaca: Merk langsung berganti dan port dipindahkan otomatis begitu router terbaca lagi.

import type { QcBridge, RotationResult, RotationStatus } from '@countrylock/bridge-contract';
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

/** Letak port perangkat saat ini, dilihat dari Merk tujuan. */
type Survey =
  | { kind: 'unreadable' }
  | { kind: 'occupied'; port: string }
  | { kind: 'found'; from: ProfileChoice; port: string }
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
  const [target, ...rest] = await Promise.all([to, ...others].map((c) => read(c.brandId)));
  if (target?.activePort) return { kind: 'occupied', port: target.activePort };
  // Bridge kosong terbaca 'diverged'; selain itu router atau port komputer tidak terbaca (`status()`).
  const unreadable = (s: RotationStatus | null | undefined) =>
    !s || (s.activePort === null && s.drift !== 'diverged');
  if (unreadable(target) || rest.some(unreadable)) return { kind: 'unreadable' };

  const holders = others.flatMap((from, i) => {
    const port = rest[i]?.activePort;
    return port ? [{ from, port, half: rest[i]?.drift === 'half' }] : [];
  });
  const holder =
    holders.find((h) => h.from.bridge === preferred) ?? (holders.length === 1 ? holders[0] : null);
  if (holder) {
    return holder.half
      ? { kind: 'half', from: holder.from }
      : { kind: 'found', from: holder.from, port: holder.port };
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
}

/** Router belum terbaca saat Merk diganti: port masih harus menyusul ke `bridge`. */
interface Pending {
  bridge: string;
  /** Bridge Merk sebelumnya; didahulukan bila lebih dari satu bridge punya port. */
  preferred: string | null;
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
  rotation: Pick<UseRouterRotation, 'moveTo' | 'reload'>;
  brandId: string | null;
  choices: readonly ProfileChoice[];
  /** Inject berjalan atau mode Multi: permintaan dan dialog gugur, pemindahan yang menunggu ditunda. */
  disabled: boolean;
  /** Alamat router dipakai perangkat lain atau sandinya ditolak: jangan terus mencoba. */
  held: boolean;
  select(brandId: string): void;
}): { request(brandId: string): Promise<void>; checking: boolean; dialog: ReactNode } {
  const [move, setMove] = useState<Move | null>(null);
  /** Router sedang dibaca; field Merk dikunci supaya hanya ada satu permintaan pada satu waktu. */
  const [checking, setChecking] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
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
  const askInterface = (from: ProfileChoice) =>
    toast.error(`Pilih satu Interface dulu untuk ${from.name}`, {
      description: `Ada lebih dari satu port perangkat di bridge ${from.bridge}.`,
    });
  const warnAmbiguous = () =>
    toast.warning('Port di router tidak dipindahkan', {
      description: 'Lebih dari satu bridge punya port perangkat. Atur portnya di router.',
    });

  const request = async (nextId: string) => {
    const from = choices.find((choice) => choice.brandId === brandId);
    const to = choices.find((choice) => choice.brandId === nextId);
    if (!to || from?.bridge === to.bridge || !supportsBrandMove(bridge)) {
      select(nextId);
      return;
    }
    setChecking(true);
    const found = await survey(bridge, choices, to, from?.bridge ?? null);
    setChecking(false);
    // Auto Inject bisa mulai selagi router dibaca; Merk tidak boleh berganti di tengah inject.
    if (disabledRef.current) return;
    if (found.kind === 'half') {
      askInterface(found.from);
      return;
    }
    if (found.kind === 'found') {
      setMove({ current: brandId, from: found.from, to, port: found.port });
      return;
    }
    if (found.kind === 'unreadable') {
      toast.info('Router belum terhubung', {
        description: `Port perangkat dipindahkan otomatis ke bridge ${to.name} begitu router terhubung.`,
      });
    } else if (found.kind === 'occupied') {
      toast.info(`Pasang perangkat ${to.name} di port ${found.port}`, {
        description: `Bridge ${to.bridge} sudah punya port sendiri, jadi router tidak diubah.`,
      });
    } else if (found.kind === 'ambiguous') {
      warnAmbiguous();
    }
    setPending(
      found.kind === 'unreadable'
        ? { bridge: to.bridge, preferred: from?.bridge ?? pending?.preferred ?? null }
        : null,
    );
    select(nextId);
  };

  const confirm = async ({ from, to, port }: Move) => {
    const result = await rotation.moveTo(from.brandId, to.brandId, port);
    if (result.ok) {
      setPending(null);
      select(to.brandId);
    } else fail(`Merk belum diganti ke ${to.name}`, result.outcome);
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

  const follow = async () => {
    const now = waitingRef.current;
    if (!now) return;
    const found = await survey(bridge, choices, now.target, now.pending.preferred);
    if (waitingRef.current?.pending !== now.pending || found.kind === 'unreadable') return;
    if (found.kind === 'found') {
      const result = await rotation.moveTo(found.from.brandId, now.target.brandId, found.port);
      // Sibuk atau terputus lagi: percobaan berikutnya membaca ulang router dari awal.
      if (!result.ok && result.outcome !== 'verify-failed') return;
      if (result.ok) toast.success(`Port ${found.port} dipindahkan ke bridge ${now.target.name}`);
      else fail(`Port ${found.port} belum pindah ke bridge ${now.target.name}`, result.outcome);
    } else if (found.kind === 'half') askInterface(found.from);
    else if (found.kind === 'ambiguous') warnAmbiguous();
    else if (found.kind === 'none' && found.lost) {
      toast.error(`Port ${found.lost} terlepas dari bridge router`, {
        description: `Pilih ${found.lost} di baris Interface untuk memasangnya lagi.`,
      });
    }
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

  const dialog = (
    <AlertDialog open={move !== null && !stale} onOpenChange={(open) => !open && setMove(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Ganti Merk ke {move?.to.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Port {move?.port} di router akan dipindahkan dari bridge {move?.from.bridge} ke{' '}
            {move?.to.bridge}. Koneksi perangkat di port itu terputus sebentar.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <AlertDialogAction onClick={() => move && void confirm(move)}>
            Pindahkan dan ganti Merk
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { request, checking, dialog };
}
