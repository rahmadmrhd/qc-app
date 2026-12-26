import type { MeDto, SerialDto, SerialQcResultSummaryDto } from '@shared/contract';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { PRIMARY_ACTIONS_MAX, type ViewAction } from '@/components/page/view-page';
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
import { api } from '@/lib/api';
import { describeError } from '@/lib/api/describe-error';
import { buIdsWithLevelOf, canManageSerial } from '@/modules/auth/permissions';
import { saveFileDownload } from '@/modules/qrcode/lib/download';
import { useRegenerateQcPdf, useRevokeQcLink } from '../queries';

/** Bagian hasil QC yang dibutuhkan aksi (ringkasan terbaru di `SerialDto` maupun hasil lama dari `serialQcResults.get`). */
export type QcActionTarget = Pick<
  SerialQcResultSummaryDto,
  'id' | 'pdfState' | 'pdfAvailable' | 'publicUrl'
>;

/** Alasan Cetak dan Unduh PDF nonaktif (terlihat di tombol); `undefined` = berkas PDF tersedia untuk dipakai. */
export function pdfBlockReason(
  state: QcActionTarget['pdfState'],
  available: boolean,
): string | undefined {
  if (available) return undefined;
  return state === 'pending'
    ? 'PDF masih dibuat, tunggu sebentar'
    : 'PDF gagal dibuat, buat ulang dulu';
}

/** Menjadwalkan `run` setelah `ms`; mengembalikan id timer. */
const later = (run: () => void, ms: number) => window.setTimeout(run, ms);

/**
 * Mencetak PDF lewat iframe tersembunyi (`contentWindow.print()`), tanpa membuka tab. Bila peramban tak memberi
 * jendela cetak (iframe tak memuat atau `print` gagal), PDF dibuka di tab baru; tab yang diblokir (cetak massal: klik
 * pengguna sudah lama lewat) diganti unduhan. URL objek dibebaskan setelah selesai
 * cetak (`afterprint`) atau, sebagai cadangan, setelah jeda panjang.
 */
export function printPdfBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
  let released = false;
  let loaded = false;
  const timers: number[] = [];
  const release = () => {
    if (released) return;
    released = true;
    for (const timer of timers) window.clearTimeout(timer);
    frame.remove();
    URL.revokeObjectURL(url);
  };
  const openInTab = () => {
    if (released) return;
    frame.remove();
    // Tanpa 'noopener': dengan opsi itu `window.open` selalu mengembalikan null, jadi pemblokiran tak terdeteksi.
    const tab = window.open(url, '_blank');
    if (tab) tab.opener = null;
    else {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'hasil-qc.pdf';
      document.body.append(link);
      link.click();
      link.remove();
      toast.info('Peramban ini tidak dapat mencetak langsung. PDF diunduh sebagai gantinya.');
    }
    // Tab baru memuat berkasnya sendiri; URL dibebaskan setelah jeda yang cukup lama.
    timers.push(later(release, 60_000));
  };
  frame.addEventListener('load', () => {
    if (released || loaded) return;
    loaded = true;
    const win = frame.contentWindow;
    if (!win || typeof win.print !== 'function') {
      openInTab();
      return;
    }
    try {
      win.addEventListener('afterprint', release, { once: true });
      win.focus();
      win.print();
      timers.push(later(release, 120_000));
    } catch {
      openInTab();
    }
  });
  frame.addEventListener('error', openInTab);
  // Iframe PDF yang tak pernah memicu `load` (peramban tanpa penampil): jangan menunggu selamanya.
  timers.push(
    later(() => {
      if (!loaded) openInTab();
    }, 15_000),
  );
  document.body.append(frame);
  frame.src = url;
}

/** Mengambil PDF hasil (`serialQcResults.pdf`, biner) lalu mencetaknya. */
export async function printQcPdf(id: string): Promise<void> {
  const file = await api('serialQcResults.pdf', { id });
  printPdfBlob(new Blob([file.bytes as BlobPart], { type: 'application/pdf' }));
}

/** Mengambil PDF hasil lalu mengunduhnya sebagai `qc-<SN>.pdf` (nama dari server; cadangan dari nomor unit). */
export async function downloadQcPdf(id: string, serialNumber: string): Promise<void> {
  const file = await api('serialQcResults.pdf', { id });
  saveFileDownload({
    bytes: file.bytes,
    mime: 'application/pdf',
    filename: file.filename !== '' ? file.filename : `qc-${serialNumber.trim() || 'hasil'}.pdf`,
  });
}

/** Siapa yang boleh apa pada hasil QC satu serial (server tetap menegakkan: `serial: manage` BU kini, `serial: manage` semua BU). */
export function qcResultAccess(
  me: MeDto,
  serial: SerialDto,
): { canRegenerate: boolean; canRevoke: boolean } {
  const deleted = serial.deleted !== undefined;
  return {
    canRegenerate: !deleted && buIdsWithLevelOf(me, 'serial', 'manage').includes(serial.buId),
    canRevoke:
      !deleted &&
      canManageSerial(me, [serial.buId, ...serial.buHistory.map((entry) => entry.buId)]),
  };
}

/**
 * Menggabungkan aksi hasil QC ke aksi header Serial menurut aturan bobot (maks. `PRIMARY_ACTIONS_MAX` aksi utama):
 * Cetak (lalu Unduh PDF bila masih ada tempat) menjadi aksi utama HANYA bila masih ada ruang setelah aksi utama Serial
 * dan `trailing` (seperti Pulihkan); selebihnya (Buat ulang PDF, Cabut tautan) selalu di menu "Aksi lainnya", sebelum
 * `trailing` (Hapus tetap paling bawah).
 */
export function mergeQcActions(
  serialItems: readonly ViewAction[],
  qcItems: readonly ViewAction[],
  trailing: readonly ViewAction[] = [],
): ViewAction[] {
  const primaryCount = [...serialItems, ...trailing].filter(
    (item) => !item.hidden && item.primary,
  ).length;
  let room = Math.max(0, PRIMARY_ACTIONS_MAX - primaryCount);
  const head = serialItems.filter((item) => item.primary);
  const tail = serialItems.filter((item) => !item.primary);
  const promoted: ViewAction[] = [];
  const menuQc: ViewAction[] = [];
  for (const item of qcItems) {
    const promotable = item.id === 'qc-print' || item.id === 'qc-download';
    if (promotable && !item.hidden && room > 0) {
      promoted.push({ ...item, primary: true });
      room--;
    } else {
      menuQc.push(item);
    }
  }
  return [...head, ...promoted, ...tail, ...menuQc, ...trailing];
}

export interface UseQcResultActionsOptions {
  me: MeDto;
  /** undefined selama serial belum dimuat: semua aksi tersembunyi. */
  serial: SerialDto | undefined;
  /** Hasil yang dikerjakan; `undefined` = serial tanpa hasil (semua aksi tersembunyi). */
  result: QcActionTarget | undefined;
}

export interface QcResultActions {
  /** Cetak, Unduh PDF, Buat ulang PDF, Cabut tautan publik (urut itu; Cetak di depan untuk `mergeQcActions`). */
  items: ViewAction[];
  /** Dialog konfirmasi cabut tautan; render sekali di halaman. */
  dialog: ReactNode;
  /** Untuk tombol "Buat ulang" di bagian hasil (status gagal). */
  regenerate: { available: boolean; busy: boolean; run: () => void };
}

/**
 * Aksi hasil Form QC (satu sumber untuk header detail Serial dan dialog hasil lama): Cetak, Unduh PDF, Buat ulang PDF,
 * dan Cabut tautan publik. Cetak/Unduh aktif selama `pdfAvailable` true (termasuk saat PDF lama masih ada ketika
 * sedang dibuat ulang); nonaktif dengan alasan terlihat bila berkas PDF belum ada; Buat ulang hanya bagi
 * `serial: manage` pada BU saat ini serial; Cabut hanya bagi `serial: manage` semua BU riwayat dan selama tautan masih ada.
 */
export function useQcResultActions({
  me,
  serial,
  result,
}: UseQcResultActionsOptions): QcResultActions {
  const regenerateMutation = useRegenerateQcPdf();
  const revokeMutation = useRevokeQcLink();
  const [working, setWorking] = useState<'print' | 'download' | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const access = serial ? qcResultAccess(me, serial) : { canRegenerate: false, canRevoke: false };
  const none = result === undefined || serial === undefined;
  const reason = result ? pdfBlockReason(result.pdfState, result.pdfAvailable) : undefined;

  async function work(kind: 'print' | 'download', job: () => Promise<void>): Promise<void> {
    if (working !== null) return;
    setWorking(kind);
    try {
      await job();
    } catch (failure) {
      toast.error(describeError(failure));
    } finally {
      setWorking(null);
    }
  }

  function runRegenerate(): void {
    if (!result) return;
    regenerateMutation.mutate(result.id, {
      onSuccess: () =>
        toast.success('PDF sedang dibuat ulang. Tautan dan QR yang sama tetap berlaku.'),
      onError: (failure) => toast.error(describeError(failure)),
    });
  }

  function runRevoke(): void {
    if (!result) return;
    revokeMutation.mutate(result.id, {
      onSuccess: () => {
        setConfirmRevoke(false);
        toast.success('Tautan publik dicabut');
      },
      onError: (failure) => {
        setConfirmRevoke(false);
        toast.error(describeError(failure));
      },
    });
  }

  const items: ViewAction[] = [
    {
      id: 'qc-print',
      action: 'print',
      label: 'Cetak hasil QC',
      hidden: none,
      busy: working === 'print',
      disabled: reason !== undefined,
      ...(reason ? { disabledReason: reason } : {}),
      onSelect: () => {
        if (result) void work('print', () => printQcPdf(result.id));
      },
    },
    {
      id: 'qc-download',
      action: 'download',
      label: 'Unduh PDF',
      hidden: none,
      busy: working === 'download',
      disabled: reason !== undefined,
      ...(reason ? { disabledReason: reason } : {}),
      onSelect: () => {
        if (result) void work('download', () => downloadQcPdf(result.id, serial?.serial ?? ''));
      },
    },
    {
      id: 'qc-regenerate',
      action: 'refresh',
      label: 'Buat ulang PDF',
      hidden: none || !access.canRegenerate,
      busy: regenerateMutation.isPending,
      onSelect: runRegenerate,
    },
    {
      id: 'qc-revoke',
      action: 'delete',
      label: 'Cabut tautan publik',
      hidden: none || !access.canRevoke || !result?.publicUrl,
      busy: revokeMutation.isPending,
      onSelect: () => setConfirmRevoke(true),
    },
  ];

  const dialog = (
    <AlertDialog
      open={confirmRevoke}
      onOpenChange={(next) => {
        if (revokeMutation.isPending && !next) return;
        setConfirmRevoke(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cabut tautan publik?</AlertDialogTitle>
          <AlertDialogDescription>
            Tautan lama dan QR di PDF yang sudah tercetak tidak akan berfungsi lagi, dan tautan yang
            dicabut tidak bisa diaktifkan kembali. PDF tetap bisa dicetak dan diunduh di sini.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={revokeMutation.isPending}>Batal</AlertDialogCancel>
          <AlertDialogAction
            color="destructive"
            variant="solid"
            disabled={revokeMutation.isPending}
            onClick={(event) => {
              // Dialog ditutup setelah server menjawab (bukan otomatis oleh Radix).
              event.preventDefault();
              runRevoke();
            }}
          >
            {revokeMutation.isPending ? 'Mencabut…' : 'Cabut tautan'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    items,
    dialog,
    regenerate: {
      available: !none && access.canRegenerate,
      busy: regenerateMutation.isPending,
      run: runRegenerate,
    },
  };
}
