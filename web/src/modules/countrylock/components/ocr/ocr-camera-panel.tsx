// Panel Kamera OCR di area tengah ruang kerja Country Lock: berdampingan dengan panel web (tetap tampil saat
// panel web disembunyikan, di mode Tunggal maupun Multi). Berisi pilih kamera (`Select`), putar 90°, zoom,
// status, dan daftar maks. 3 kandidat `n/5` dengan hitung mundur. Tombol X mematikan OCR.

import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import { READINGS_NEEDED } from '@countrylock/ocr/candidates';
import type { LabelFormat } from '@countrylock/ocr/label-format';
import { RotateCw, X } from 'lucide-react';
import { type MouseEvent, useEffect, useRef } from 'react';
import { formatZoom } from '@/components/camera/camera-caps';
import { nextDevice, ScanCameraControls } from '@/components/camera/camera-controls';
import { CAMERA_ERROR_TEXT } from '@/components/camera/use-camera-stream';
import { usePinchZoom } from '@/components/camera/use-pinch-zoom';
import { ZoomSlider } from '@/components/camera/zoom-slider';
import { Select } from '@/components/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isDesktop } from '@/lib/platform';
import { cn } from '@/lib/utils';
import type { OcrEngine } from '../../ocr/ocr-engine';
import type { OcrRotate } from '../../ocr/ocr-prefs';
import { type OcrFrameInfo, type OcrScanPhase, useOcrScan } from '../../ocr/use-ocr-scan';
import { PANEL_BAR_CLASS } from '../workbench/bar';
import { SimilarPassword } from './similar-password';

export interface OcrCameraPanelProps {
  cameraId: string;
  rotate: OcrRotate;
  format: LabelFormat;
  onCameraChange(deviceId: string): void;
  onRotate(): void;
  onClose(): void;
  onAddScan(entry: ScanEntry, picked?: boolean): Promise<ScanOutcome>;
  /** Ganti teks status bawaan (bawaannya berbicara soal antrean desktop). */
  phaseText?: Partial<Record<OcrScanPhase, string>>;
  onFrame?: (info: OcrFrameInfo) => void;
  /** Layar sentuh ponsel: senter, ganti kamera, zoom mengambang, cubit, dan ketuk untuk fokus. */
  touch?: boolean;
  source?: ScanEntry['source'];
  /** Suntikan untuk tes unit. */
  createEngine?: (onProgress?: (loaded: number, total: number) => void) => Promise<OcrEngine>;
  captureFrame?: (video: HTMLVideoElement, rotate: OcrRotate) => Promise<ImageBitmap | null>;
  frameIntervalMs?: number;
}

export function OcrCameraPanel({
  cameraId,
  rotate,
  format,
  onCameraChange,
  onRotate,
  onClose,
  onAddScan,
  onFrame,
  phaseText,
  touch,
  source,
  createEngine,
  captureFrame,
  frameIntervalMs,
}: OcrCameraPanelProps) {
  const scan = useOcrScan({
    cameraId,
    rotate,
    format,
    onAddScan,
    onFrame,
    source,
    createEngine,
    captureFrame,
    frameIntervalMs,
  });

  const { camera } = scan;
  // Izin ditolak dan kamera sibuk bisa diperbaiki operator, jadi sebabnya ditulis.
  // Hanya di fase galat: "versi lama" didahulukan dan tak punya tombol Coba lagi.
  const cameraKind =
    scan.phase === 'error' && camera.state.status === 'error' ? camera.state.kind : null;
  const statusText =
    cameraKind === 'denied' && isDesktop()
      ? 'Izin kamera ditolak. Izinkan di Setelan Windows > Privasi & keamanan > Kamera, lalu coba lagi.'
      : cameraKind === 'denied' || cameraKind === 'busy'
        ? CAMERA_ERROR_TEXT[cameraKind]
        : (phaseText?.[scan.phase] ?? scan.statusText);
  // Kamera tersimpan sudah dicabut (`exact` gagal, daftar kamera kosong): kosongkan pilihan agar kamera bawaan dicoba.
  // Izin ditolak atau kamera sibuk tidak menghapus pilihan.
  const cameraMissing = camera.state.status === 'error' && camera.state.kind === 'notfound';
  const onCameraChangeRef = useRef(onCameraChange);
  onCameraChangeRef.current = onCameraChange;
  useEffect(() => {
    if (cameraMissing && cameraId !== '') onCameraChangeRef.current('');
  }, [cameraMissing, cameraId]);
  const cameraOptions = camera.devices.map((d) => ({ value: d.id, label: d.label }));
  const selectedCamera = cameraOptions.some((o) => o.value === cameraId)
    ? cameraId
    : cameraOptions.some((o) => o.value === camera.activeDeviceId)
      ? camera.activeDeviceId
      : (cameraOptions[0]?.value ?? '');

  const pinch = usePinchZoom({
    zoom: camera.zoom,
    range: camera.zoomRange,
    setZoom: (value) => void camera.setZoom(value),
  });
  const gestures = touch
    ? {
        onPointerDown: pinch.onPointerDown,
        onPointerMove: pinch.onPointerMove,
        onPointerUp: pinch.onPointerUp,
        onPointerCancel: pinch.onPointerCancel,
        onClick: (event: MouseEvent<HTMLDivElement>) => {
          // Gambar yang diputar tak bisa dipetakan ke titik sensor.
          if (rotate !== 0 || pinch.wasPinching()) return;
          const box = event.currentTarget.getBoundingClientRect();
          camera.focusAt({ x: event.clientX - box.left, y: event.clientY - box.top }, box);
        },
      }
    : {};

  const progressPct =
    scan.progress && scan.progress.total > 0
      ? Math.min(100, Math.round((scan.progress.loaded / scan.progress.total) * 100))
      : null;

  const secondsLeft = scan.msLeft > 0 ? Math.ceil(scan.msLeft / 1000) : 0;

  const statusToneClass =
    scan.phase === 'outdated' || scan.phase === 'error'
      ? 'text-destructive-text'
      : scan.phase === 'added'
        ? 'text-success-text'
        : scan.phase === 'exists' ||
            scan.phase === 'already-rejected' ||
            scan.phase === 'mismatch' ||
            scan.phase === 'add-failed'
          ? 'text-warning-text'
          : scan.phase === 'reading'
            ? 'text-info-text'
            : 'text-muted-foreground';

  return (
    <section
      aria-label="Kamera OCR"
      data-slot="ocr-camera-panel"
      className="flex h-full min-h-0 w-full flex-col bg-card"
    >
      <div data-slot="workbench-bar" className={PANEL_BAR_CLASS}>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Kamera OCR</h2>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          color="secondary"
          aria-label="Tutup Kamera OCR"
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <div className="min-w-0 flex-1">
          <Select
            id="ocr-camera-select"
            label="Kamera"
            hideLabel
            placeholder="Pilih kamera"
            options={cameraOptions}
            value={selectedCamera}
            onValueChange={onCameraChange}
            disabled={cameraOptions.length === 0}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="secondary"
          aria-label={`Putar 90° (sekarang ${rotate}°)`}
          onClick={onRotate}
        >
          <RotateCw aria-hidden />
          {rotate}°
        </Button>
      </div>

      <div
        {...gestures}
        className={cn(
          'relative min-h-[160px] flex-1 overflow-hidden bg-black',
          touch && 'touch-none',
        )}
      >
        <video
          ref={camera.videoRef}
          autoPlay
          playsInline
          muted
          className="h-full w-full object-contain transition-transform"
          style={rotate === 0 ? undefined : { transform: `rotate(${rotate}deg)` }}
        />

        {touch ? (
          <ScanCameraControls
            camera={camera}
            onSwitchCamera={() => {
              const next = nextDevice(camera, selectedCamera);
              if (next) onCameraChange(next.id);
            }}
          />
        ) : camera.zoomRange ? (
          <div className="absolute top-1/2 right-2 flex -translate-y-1/2 flex-col items-center gap-1">
            <span className="rounded bg-black/60 px-1.5 py-0.5 font-mono text-[11px] text-white">
              {formatZoom(camera.zoom)}
            </span>
            <ZoomSlider
              value={camera.zoom}
              range={camera.zoomRange}
              onChange={(v) => void camera.setZoom(v)}
              length="clamp(7rem, 40%, 11rem)"
            />
          </div>
        ) : null}

        {scan.phase === 'outdated' || scan.phase === 'error' ? (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/90 p-4 text-center"
          >
            <p className="text-sm font-medium text-destructive-text">{statusText}</p>
            {scan.canRetry ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                color="primary"
                onClick={scan.retry}
              >
                Coba lagi
              </Button>
            ) : null}
          </div>
        ) : scan.phase === 'loading-model' || scan.phase === 'loading-camera' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/80 p-4 text-center">
            <p className="text-sm text-muted-foreground">
              {progressPct !== null ? `${statusText} (${progressPct}%)` : scan.statusText}
            </p>
          </div>
        ) : null}
      </div>

      <div className="shrink-0 space-y-2 border-t p-3">
        {scan.phase !== 'outdated' && scan.phase !== 'error' ? (
          <div className="flex items-center justify-between gap-2 text-xs">
            <p role="status" className={`min-w-0 truncate font-medium ${statusToneClass}`}>
              {statusText}
            </p>
            {scan.candidates.length > 0 && secondsLeft > 0 ? (
              <span className="shrink-0 text-muted-foreground">Reset {secondsLeft} dtk</span>
            ) : null}
          </div>
        ) : null}

        {scan.candidates.length > 0 ? (
          <ul className="space-y-1.5" aria-label="Kandidat OCR">
            {scan.candidates.map((candidate) => (
              <li key={`${candidate.username}\u0000${candidate.password}`}>
                <button
                  type="button"
                  onClick={() => void scan.pick(candidate)}
                  className="flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0 truncate font-mono">
                    {candidate.username} /{' '}
                    <SimilarPassword password={candidate.password} charset={format.charset} />
                  </span>
                  <Badge variant="soft" color="info" className="shrink-0 font-mono">
                    {candidate.count}/{READINGS_NEEDED}
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
