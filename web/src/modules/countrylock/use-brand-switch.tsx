// Ganti Merk di Mode Tunggal (keputusan pemilik 2026-12-23, menggantikan blokir K2 spek fase 6). Merk beda bridge: port
// perangkat dipindahkan ke bridge Merk baru sesudah operator setuju, karena langkah itu menulis ke router. Gagal = Merk tetap.

import type { QcBridge, RotationResult } from '@countrylock/bridge-contract';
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

type Failure = Extract<RotationResult, { ok: false }>['outcome'];

const FAILURE_REASON: Record<Failure, string> = {
  busy: 'Router sedang dipakai proses lain. Coba lagi setelah selesai.',
  unreachable: 'Router tidak bisa dibaca. Cek koneksi dan baris Interface, lalu coba lagi.',
  'verify-failed': 'Port gagal dipindahkan. Cek baris Interface sebelum lanjut.',
};

interface Move {
  from: ProfileChoice;
  to: ProfileChoice;
  port: string;
}

export function useBrandSwitch({
  bridge,
  rotation,
  brandId,
  choices,
  disabled,
  select,
}: {
  bridge: QcBridge;
  rotation: Pick<UseRouterRotation, 'moveTo'>;
  brandId: string | null;
  choices: readonly ProfileChoice[];
  /** Inject berjalan atau mode Multi: permintaan yang belum selesai dan dialog yang terbuka gugur. */
  disabled: boolean;
  select(brandId: string): void;
}): { request(brandId: string): Promise<void>; checking: boolean; dialog: ReactNode } {
  const [move, setMove] = useState<Move | null>(null);
  /** Router sedang dibaca; field Merk dikunci supaya hanya ada satu permintaan pada satu waktu. */
  const [checking, setChecking] = useState(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  // Yang disetujui operator harus sama dengan yang ditulis: bundel atau Merk yang berubah menutup dialog.
  const same = (choice: ProfileChoice) =>
    choices.some((c) => c.brandId === choice.brandId && c.bridge === choice.bridge);
  const stale =
    move !== null &&
    (disabled || brandId !== move.from.brandId || !same(move.from) || !same(move.to));
  useEffect(() => {
    if (stale) setMove(null);
  }, [stale]);

  const fail = (to: ProfileChoice, outcome: Failure) =>
    toast.error(`Merk belum diganti ke ${to.name}`, { description: FAILURE_REASON[outcome] });

  const request = async (nextId: string) => {
    const from = choices.find((choice) => choice.brandId === brandId);
    const to = choices.find((choice) => choice.brandId === nextId);
    if (!from || !to || from.bridge === to.bridge || !supportsBrandMove(bridge)) {
      select(nextId);
      return;
    }
    const read = (id: string) => bridge.routerRotation.status(id).catch(() => null);
    setChecking(true);
    const [source, target] = await Promise.all([read(from.brandId), read(to.brandId)]);
    setChecking(false);
    // Auto Inject bisa mulai selagi router dibaca; Merk tidak boleh berganti di tengah inject.
    if (disabledRef.current) return;
    if (!source?.activePort) {
      // Bridge kosong terbaca 'diverged'; selain itu router atau port komputer tidak terbaca (`status()`).
      if (source?.drift !== 'diverged') {
        toast.warning('Port di router tidak dipindahkan', {
          description: `Router tidak bisa dibaca. Setelah router terhubung, pilih ${from.name} lalu ${to.name} lagi.`,
        });
      }
      select(nextId);
      return;
    }
    if (source.drift === 'half') {
      toast.error(`Pilih satu Interface dulu untuk ${from.name}`, {
        description: `Ada lebih dari satu port perangkat di bridge ${from.bridge}.`,
      });
      return;
    }
    if (target?.activePort) {
      toast.info(`Pasang perangkat ${to.name} di port ${target.activePort}`, {
        description: `Bridge ${to.bridge} sudah punya port sendiri, jadi router tidak diubah.`,
      });
      select(nextId);
      return;
    }
    if (!target || target.drift === 'none') {
      fail(to, 'unreachable');
      return;
    }
    setMove({ from, to, port: source.activePort });
  };

  const confirm = async ({ to, port }: Move) => {
    const result = await rotation.moveTo(to.brandId, port);
    if (result.ok) select(to.brandId);
    else fail(to, result.outcome);
  };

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
