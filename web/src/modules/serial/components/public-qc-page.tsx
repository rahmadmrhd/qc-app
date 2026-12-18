import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { isAuthenticated } from '@/modules/auth/session';
import { saveFileDownload } from '@/modules/qrcode/lib/download';
import { formatDay } from '../lib/labels';
import {
  fetchPublicQcPdf,
  fetchPublicQcResult,
  PublicQcError,
  publicQcFileUrl,
} from '../lib/public-api';
import { printPdfBlob } from '../lib/use-qc-result-actions';
import { QcAnswerTable, QcVerdictBadge } from './qc-result-section';

export interface PublicQcPageProps {
  token: string;
  /** Pemegang tautan yang punya sesi DAN berizin: pindah (replace) ke detail Serial. */
  onOpenSerial: (serialId: string) => void;
}

/** Satu pesan untuk tautan salah, dicabut, tak ada, dan kena batas laju (tak membocorkan alasannya). */
export const INVALID_LINK_TITLE = 'Tautan tidak berlaku atau terlalu banyak permintaan';

function useHeadMeta(name: string, content: string): void {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = name;
    meta.content = content;
    document.head.append(meta);
    return () => meta.remove();
  }, [name, content]);
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-svh bg-muted/40 p-4">
      <main className="mx-auto max-w-3xl space-y-5 py-4">{children}</main>
    </div>
  );
}

function PhotoGallery({
  token,
  photos,
}: {
  token: string;
  photos: readonly { id: string; label: string }[];
}) {
  const [open, setOpen] = useState<{ id: string; label: string } | null>(null);
  return (
    <section aria-label="Foto bukti" className="rounded-xl border bg-card p-4">
      <h2 className="mb-2 text-sm font-semibold">Foto bukti</h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {photos.map((photo) => (
          <li key={photo.id}>
            <button
              type="button"
              aria-label={`Buka foto ${photo.label} ukuran penuh`}
              onClick={() => setOpen(photo)}
              className="relative block aspect-[4/3] w-full overflow-hidden rounded-lg border bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={publicQcFileUrl(token, photo.id)}
                alt={photo.label}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="size-full object-cover"
              />
              <span className="absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 text-[10px] text-white">
                {photo.label}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open ? (
        <Dialog open onOpenChange={(next) => !next && setOpen(null)}>
          <DialogContent className="max-w-4xl">
            <DialogHeader>
              <DialogTitle>{open.label}</DialogTitle>
              <DialogDescription>Foto bukti hasil inspeksi QC</DialogDescription>
            </DialogHeader>
            <div className="flex justify-center">
              <img
                src={publicQcFileUrl(token, open.id)}
                alt={open.label}
                referrerPolicy="no-referrer"
                className="max-h-[75dvh] max-w-full rounded object-contain"
              />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}

/**
 * Halaman publik hasil Form QC lewat tautan bertoken (tanpa login): ringkasan unit, tabel jawaban, dan foto bukti.
 * Pemegang tautan yang SUDAH punya sesi (status sesi hasil `GET /api/v1/me` saat boot, tanpa pemicu pengalihan login)
 * dan berizin membaca hasil itu (`serialQcResults.get`) langsung dipindah ke detail Serial; 401/403/404 = tetap di sini.
 * Pengunjung tanpa sesi melihat tombol masuk. Semua kegagalan token memakai satu pesan seragam.
 */
export function PublicQcPage({ token, onOpenSerial }: PublicQcPageProps) {
  useHeadMeta('referrer', 'no-referrer');
  useHeadMeta('robots', 'noindex');
  const signedIn = isAuthenticated();
  // Menyimpan `resultId` yang pemeriksaan izinnya gagal/ditolak agar pergantian `token` langsung memeriksa ulang tanpa kilasan isi.
  const [stayedForId, setStayedForId] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<'print' | 'download' | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const result = useQuery({
    queryKey: ['serial', 'public-qc', token],
    queryFn: () => fetchPublicQcResult(token),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const data = result.data;
  const resultId = data?.resultId;
  const checkingAccess = signedIn && resultId !== undefined && stayedForId !== resultId;

  useEffect(() => {
    if (!signedIn || resultId === undefined) return;
    let cancelled = false;
    // Panggilan langsung (bukan lewat react-query): 401 tidak boleh memicu pengalihan ke login dari halaman publik.
    api('serialQcResults.get', { id: resultId }).then(
      (own) => {
        // Tetap pada layar "memuat" sampai navigasi selesai (tanpa kilasan isi publik).
        if (!cancelled) onOpenSerial(own.serialId);
      },
      () => {
        if (!cancelled) setStayedForId(resultId);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [signedIn, resultId, onOpenSerial]);

  if (result.isPending || checkingAccess) {
    return (
      <Shell>
        <p className="text-sm text-muted-foreground">Memuat hasil QC…</p>
      </Shell>
    );
  }
  if (result.isError || !data) {
    const invalid = result.error instanceof PublicQcError && result.error.isInvalidLink;
    return (
      <Shell>
        <section role="alert" className="space-y-2 rounded-lg border bg-card p-5">
          <h1 className="text-xl font-semibold">
            {invalid ? INVALID_LINK_TITLE : 'Hasil QC belum bisa dimuat'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {invalid
              ? 'Tautan ini salah, sudah dicabut, atau terlalu sering dicoba. Minta tautan baru ke tim QC kalau masih perlu.'
              : 'Koneksi bermasalah atau server sedang sibuk. Coba lagi sebentar lagi.'}
          </p>
          {invalid ? null : (
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="sm"
              onClick={() => void result.refetch()}
            >
              Coba lagi
            </Button>
          )}
        </section>
      </Shell>
    );
  }

  async function handlePrintPdf(): Promise<void> {
    if (pdfBusy !== null || !data) return;
    setPdfBusy('print');
    setPdfError(null);
    try {
      const file = await fetchPublicQcPdf(token, data.serials[0] ?? '');
      printPdfBlob(new Blob([file.bytes as BlobPart], { type: 'application/pdf' }));
    } catch (error) {
      setPdfError(
        error instanceof PublicQcError && error.isInvalidLink
          ? 'PDF tidak tersedia atau tautan sudah tidak berlaku.'
          : 'PDF belum bisa dicetak. Coba lagi sebentar lagi.',
      );
    } finally {
      setPdfBusy(null);
    }
  }

  async function handleDownloadPdf(): Promise<void> {
    if (pdfBusy !== null || !data) return;
    setPdfBusy('download');
    setPdfError(null);
    try {
      const file = await fetchPublicQcPdf(token, data.serials[0] ?? '');
      saveFileDownload(file);
    } catch (error) {
      setPdfError(
        error instanceof PublicQcError && error.isInvalidLink
          ? 'PDF tidak tersedia atau tautan sudah tidak berlaku.'
          : 'PDF belum bisa diunduh. Coba lagi sebentar lagi.',
      );
    } finally {
      setPdfBusy(null);
    }
  }

  const buDisplay =
    data.buMove && data.buMove.from !== '' && data.buMove.to !== ''
      ? `${data.buMove.from} → ${data.buMove.to}`
      : data.buLabel;

  return (
    <Shell>
      <header className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5" aria-hidden /> Hasil inspeksi QC resmi
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-all font-mono text-xl font-semibold">
              {data.serials.join(' / ')}
            </h1>
            <QcVerdictBadge verdict={data.verdict} />
          </div>
          {data.pdfAvailable ? (
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton
                action="print"
                label="Cetak"
                size="sm"
                busy={pdfBusy === 'print'}
                busyLabel="Menyiapkan…"
                disabled={pdfBusy !== null}
                onClick={handlePrintPdf}
              />
              <ActionButton
                action="download"
                label="Unduh PDF"
                size="sm"
                busy={pdfBusy === 'download'}
                busyLabel="Mengunduh…"
                disabled={pdfBusy !== null}
                onClick={handleDownloadPdf}
              />
            </div>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {data.itemLabel} · diperiksa {formatDay(data.testDate)} oleh {data.actorName}
        </p>
        {buDisplay || data.locationLabel ? (
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {buDisplay ? (
              <div className="flex items-center gap-1">
                <dt className="font-medium text-foreground">BU:</dt>
                <dd>{buDisplay}</dd>
              </div>
            ) : null}
            {data.locationLabel ? (
              <div className="flex items-center gap-1">
                <dt className="font-medium text-foreground">Lokasi:</dt>
                <dd>{data.locationLabel}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {pdfError ? (
          <p role="alert" className="text-sm text-destructive-text">
            {pdfError}
          </p>
        ) : null}
      </header>

      <section aria-label="Hasil form QC" className="rounded-xl border bg-card p-4">
        <h2 className="mb-2 text-sm font-semibold">
          {data.formName}{' '}
          <span className="font-normal text-muted-foreground">· versi {data.version}</span>
        </h2>
        {data.verdict === 'fail' && data.failNote !== undefined && data.failNote.trim() !== '' ? (
          <div
            role="note"
            className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
          >
            <p className="font-medium text-destructive-text">Catatan tidak lolos</p>
            <p className="whitespace-pre-line break-words">{data.failNote}</p>
          </div>
        ) : null}
        <QcAnswerTable fields={data.fields} answers={data.answers} />
      </section>

      {data.photos.length > 0 ? <PhotoGallery token={token} photos={data.photos} /> : null}

      {signedIn ? null : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
          <span className="text-muted-foreground">
            Punya akun QC App? Masuk untuk melihat detail lengkap (stok, riwayat, laporan).
          </span>
          <Button asChild size="sm" color="primary">
            <a href="/login">Masuk untuk detail lengkap</a>
          </Button>
        </div>
      )}
      <p className="text-center text-xs text-muted-foreground">
        Data terbatas. Tautan ini tidak memuat stok, alamat surel, atau catatan internal.
      </p>
    </Shell>
  );
}
