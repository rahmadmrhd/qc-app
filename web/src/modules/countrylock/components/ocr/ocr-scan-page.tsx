// Halaman uji OCR di ponsel (Gerbang 1): kamera + hasil bacaan, tanpa sambungan ke desktop. Hasil hanya di
// memori halaman ini: tidak disimpan, dikirim, atau dicatat (berisi sandi perangkat).

import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import { DEFAULT_LABEL_FORMAT, type LabelFormat } from '@countrylock/ocr/label-format';
import { ScanText, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { ListPage } from '@/components/page/list-page';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { OcrRotate } from '../../ocr/ocr-prefs';
import type { OcrFrameInfo } from '../../ocr/use-ocr-scan';
import { LabelFormatDialog } from './label-format-dialog';
import { OcrCameraPanel, type OcrCameraPanelProps } from './ocr-camera-panel';
import { SimilarPassword } from './similar-password';

interface ScanResult {
  username: string;
  password: string;
  /** Detik sejak bingkai pertama berisi teks; `null` bila tak terukur. */
  seconds: number | null;
  picked: boolean;
}

// Dua desimal agar 5,04 detik tak tampak sebagai 5 (batas Gerbang 1). Ketukan kandidat tidak diberi waktu.
const timeText = ({ seconds, picked }: ScanResult) => {
  if (picked) return 'dipilih manual';
  if (seconds === null) return '-';
  return `${seconds.toLocaleString('id-ID', { maximumFractionDigits: 2 })} dtk`;
};

// Teks bawaan panel berbicara soal desktop dan antrean, yang belum ada di halaman ini.
const PHASE_TEXT = {
  added: 'Terbaca',
  exists: 'Sudah ada di daftar',
  outdated: 'Versi lama. Muat ulang halaman.',
};

export type OcrScanPageProps = Pick<
  OcrCameraPanelProps,
  'createEngine' | 'captureFrame' | 'frameIntervalMs'
>;

export function OcrScanPage(engineProps: OcrScanPageProps) {
  const [open, setOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [format, setFormat] = useState<LabelFormat>(DEFAULT_LABEL_FORMAT);
  const [cameraId, setCameraId] = useState('');
  const [rotate, setRotate] = useState<OcrRotate>(0);
  const [results, setResults] = useState<readonly ScanResult[]>([]);
  const [frame, setFrame] = useState<OcrFrameInfo | null>(null);
  const resultsRef = useRef(results);
  resultsRef.current = results;
  const firstSeenRef = useRef<number | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  function openCamera() {
    firstSeenRef.current = null;
    setFrame(null);
    setOpen(true);
  }

  function onFrame(info: OcrFrameInfo) {
    setFrame(info);
    if (info.idle) firstSeenRef.current = null;
    else firstSeenRef.current ??= info.startedAt;
  }

  async function onAddScan(entry: ScanEntry, picked = false): Promise<ScanOutcome> {
    const since = firstSeenRef.current;
    firstSeenRef.current = null;
    const { username, password } = entry;
    if (resultsRef.current.some((r) => r.username === username && r.password === password)) {
      return 'exists';
    }
    const seconds = since === null ? null : (Date.now() - since) / 1000;
    resultsRef.current = [{ username, password, seconds, picked }, ...resultsRef.current];
    setResults(resultsRef.current);
    return 'added';
  }

  const last = results[0];

  return (
    <ListPage title="OCR Scan">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Halaman uji: hasil bacaan belum dikirim ke desktop dan hilang saat halaman ditutup.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={openCamera}>
            <ScanText aria-hidden />
            Mulai scan
          </Button>
          <Button
            type="button"
            variant="outline"
            color="secondary"
            onClick={() => setFormatOpen(true)}
          >
            Format label
          </Button>
          {results.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              color="destructive"
              onClick={() => setResults([])}
            >
              <Trash2 aria-hidden />
              Hapus semua
            </Button>
          ) : null}
        </div>

        {results.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada hasil.</p>
        ) : (
          <ul aria-label="Hasil scan" className="space-y-2">
            {results.map((result) => (
              <li
                key={`${result.username}\u0000${result.password}`}
                className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3 text-sm"
              >
                <span className="min-w-0 break-all font-mono">
                  {result.username} /{' '}
                  <SimilarPassword password={result.password} charset={format.charset} />
                </span>
                <span className="shrink-0 text-muted-foreground">{timeText(result)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent
          ref={contentRef}
          size="full"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            contentRef.current?.focus();
          }}
        >
          <AlertDialogTitle className="sr-only">Scan stiker</AlertDialogTitle>
          <AlertDialogDescription className="sr-only">
            Arahkan kamera ke stiker perangkat.
          </AlertDialogDescription>
          <div className="flex h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-0 flex-col">
            <div className="min-h-0 flex-1">
              <OcrCameraPanel
                {...engineProps}
                cameraId={cameraId}
                rotate={rotate}
                format={format}
                onCameraChange={setCameraId}
                onRotate={() => setRotate(((rotate + 90) % 360) as OcrRotate)}
                onClose={() => setOpen(false)}
                onAddScan={onAddScan}
                onFrame={onFrame}
                phaseText={PHASE_TEXT}
              />
            </div>
            <div className="shrink-0 border-t px-3 py-2 text-xs text-muted-foreground">
              <p className="break-all">
                {last
                  ? `Terakhir: ${last.username} (${timeText(last)}), total ${results.length}`
                  : 'Belum ada hasil.'}
              </p>
              {results.length > 0 ? (
                // Mengulang stiker yang sama tanpa menutup kamera dan memuat model lagi.
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  color="destructive"
                  onClick={() => setResults([])}
                >
                  Hapus hasil
                </Button>
              ) : null}
              {frame ? (
                <p>
                  Bingkai {frame.width}×{frame.height}, {frame.ms} ms, WASM 1 thread
                </p>
              ) : null}
            </div>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      <LabelFormatDialog
        open={formatOpen}
        onOpenChange={setFormatOpen}
        format={format}
        description="Berlaku sampai halaman dimuat ulang."
        onSave={(next) => {
          setFormat(next);
          setFormatOpen(false);
        }}
      />
    </ListPage>
  );
}
