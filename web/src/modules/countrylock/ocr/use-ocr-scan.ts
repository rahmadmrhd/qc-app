// Hook pemindaian OCR kamera komputer: membuka aliran kamera (`useCameraStream`), memuat mesin OCR sekali saat
// panel dipasang, membaca satu bingkai terbaru pada satu waktu sesuai rotasi, melacak kandidat 5 bacaan dengan
// hitung mundur 5 detik, dan menyerahkan hasil sah lewat `onAddScan`.

import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import { type Candidate, createCandidateTracker } from '@countrylock/ocr/candidates';
import { type LabelFormat, readLabel } from '@countrylock/ocr/label-format';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type CameraStream, useCameraStream } from '@/components/camera/use-camera-stream';
import { createOcrEngine, type OcrEngine, type OcrLoadError } from './ocr-engine';
import type { OcrRotate } from './ocr-prefs';

const DEFAULT_FRAME_INTERVAL_MS = 120;
const COUNTDOWN_TICK_MS = 200;
const OUTCOME_HOLD_MS = 2500;
const MAX_CAPTURE_SIDE = 1280;
/** Gagal baca beruntun sebanyak ini = mesin dianggap rusak (mis. worker mati sesudah siap). */
const RECOGNIZE_FAILURES_MAX = 5;

type ScanPhase =
  | 'empty'
  | 'mismatch'
  | 'reading'
  | 'added'
  | 'exists'
  | 'already-rejected'
  | 'add-failed';

export type OcrScanPhase = 'loading-model' | 'loading-camera' | 'outdated' | 'error' | ScanPhase;

export interface OcrProgress {
  loaded: number;
  total: number;
}

/** Satu bingkai yang selesai dibaca; dipakai halaman uji untuk mengukur waktu baca. */
export interface OcrFrameInfo {
  /** `Date.now()` saat bingkai mulai ditangkap. */
  startedAt: number;
  ms: number;
  width: number;
  height: number;
  /** Tak ada teks dan tak ada kandidat yang masih menunggu. */
  idle: boolean;
}

export interface UseOcrScanOptions {
  cameraId: string;
  rotate: OcrRotate;
  format: LabelFormat;
  /** `picked` = kandidat diketuk operator, bukan lolos 5 bacaan. */
  onAddScan: (entry: ScanEntry, picked?: boolean) => Promise<ScanOutcome>;
  onFrame?: (info: OcrFrameInfo) => void;
  /** Suntikan pembuat mesin OCR untuk tes. */
  createEngine?: (onProgress?: (loaded: number, total: number) => void) => Promise<OcrEngine>;
  /** Suntikan penangkap bingkai video untuk tes (jsdom tanpa kanvas/ImageBitmap). */
  captureFrame?: (video: HTMLVideoElement, rotate: OcrRotate) => Promise<ImageBitmap | null>;
  /** Jeda antar bingkai (ms), dapat dipercepat di tes. */
  frameIntervalMs?: number;
}

export interface UseOcrScanResult {
  camera: CameraStream;
  phase: OcrScanPhase;
  statusText: string;
  progress: OcrProgress | null;
  candidates: readonly Candidate[];
  msLeft: number;
  canRetry: boolean;
  retry: () => void;
  pick: (candidate: Candidate) => Promise<void>;
}

const PHASE_TEXT: Record<OcrScanPhase, string> = {
  'loading-model': 'Memuat model OCR…',
  'loading-camera': 'Menyiapkan kamera…',
  outdated: 'Perbarui aplikasi desktop',
  error: 'Kamera atau model gagal dimuat',
  empty: 'Belum ada teks',
  mismatch: 'Label tidak cocok dengan format',
  reading: 'Sedang membaca',
  added: 'Masuk antrean',
  exists: 'Sudah ada di antrean',
  'already-rejected': 'Sudah dicoba, ditolak',
  'add-failed': 'Gagal menambahkan ke antrean',
};

let captureCanvas: HTMLCanvasElement | null = null;

async function defaultCaptureFrame(
  video: HTMLVideoElement,
  rotate: OcrRotate,
): Promise<ImageBitmap | null> {
  if (
    typeof createImageBitmap !== 'function' ||
    video.readyState < 2 ||
    video.videoWidth <= 0 ||
    video.videoHeight <= 0
  ) {
    return null;
  }

  const maxSide = Math.max(video.videoWidth, video.videoHeight);
  const scale = maxSide > MAX_CAPTURE_SIDE ? MAX_CAPTURE_SIDE / maxSide : 1;

  if (rotate === 0 && scale === 1) {
    return createImageBitmap(video);
  }

  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  const rotated = rotate === 90 || rotate === 270;
  const outWidth = rotated ? height : width;
  const outHeight = rotated ? width : height;

  if (!captureCanvas) captureCanvas = document.createElement('canvas');
  captureCanvas.width = outWidth;
  captureCanvas.height = outHeight;
  const ctx = captureCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.clearRect(0, 0, outWidth, outHeight);
  ctx.translate(outWidth / 2, outHeight / 2);
  ctx.rotate((rotate * Math.PI) / 180);
  ctx.drawImage(video, -width / 2, -height / 2, width, height);
  ctx.restore();

  return createImageBitmap(captureCanvas);
}

export function useOcrScan({
  cameraId,
  rotate,
  format,
  onAddScan,
  onFrame,
  createEngine = createOcrEngine,
  captureFrame = defaultCaptureFrame,
  frameIntervalMs = DEFAULT_FRAME_INTERVAL_MS,
}: UseOcrScanOptions): UseOcrScanResult {
  const camera = useCameraStream({ open: true, deviceId: cameraId });

  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState<OcrLoadError | null>(null);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [engineAttempt, setEngineAttempt] = useState(0);
  const [scanPhase, setScanPhase] = useState<ScanPhase>('empty');
  const [candidates, setCandidates] = useState<readonly Candidate[]>([]);
  const [msLeft, setMsLeft] = useState(0);

  const engineRef = useRef<OcrEngine | null>(null);
  const trackerRef = useRef(createCandidateTracker());
  const formatRef = useRef(format);
  formatRef.current = format;
  const rotateRef = useRef(rotate);
  rotateRef.current = rotate;
  const onAddScanRef = useRef(onAddScan);
  onAddScanRef.current = onAddScan;
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;
  const createEngineRef = useRef(createEngine);
  createEngineRef.current = createEngine;
  const captureFrameRef = useRef(captureFrame);
  captureFrameRef.current = captureFrame;
  const outcomeUntilRef = useRef(0);

  // Format berganti (mis. ganti Merk atau ubah format): kosongkan kandidat lama.
  const formatKey = `${format.username}\u0000${format.password}\u0000${format.charset}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: formatKey merangkum seluruh isi format
  useEffect(() => {
    trackerRef.current.reset();
    setCandidates([]);
    setMsLeft(0);
  }, [formatKey]);

  // Muat mesin OCR saat panel pertama dibuka (dan bila dicoba ulang setelah gagal).
  // biome-ignore lint/correctness/useExhaustiveDependencies: engineAttempt adalah pemicu Coba lagi
  useEffect(() => {
    let cancelled = false;
    setEngineReady(false);
    setEngineError(null);
    setProgress(null);

    Promise.resolve()
      .then(() =>
        createEngineRef.current((loaded, total) => {
          if (!cancelled) setProgress({ loaded, total });
        }),
      )
      .then((engine) => {
        if (cancelled) {
          engine.dispose();
          return;
        }
        engineRef.current = engine;
        setEngineReady(true);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        const kind: OcrLoadError = cause === 'outdated' ? 'outdated' : 'failed';
        setEngineError(kind);
      });

    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [engineAttempt]);

  const submitAccepted = useCallback(
    async (accepted: { username: string; password: string; seen: string[] }, picked?: boolean) => {
      let outcome: ScanOutcome = 'invalid';
      try {
        const entry: ScanEntry = {
          username: accepted.username,
          password: accepted.password,
          seen: accepted.seen,
          charset: formatRef.current.charset,
          source: 'ocr-computer',
        };
        outcome = await (picked ? onAddScanRef.current(entry, true) : onAddScanRef.current(entry));
      } catch {
        // Teks tetap: pesan galat jembatan bisa memuat sandi.
        outcomeUntilRef.current = Date.now() + OUTCOME_HOLD_MS;
        setScanPhase('add-failed');
        return;
      }
      outcomeUntilRef.current = Date.now() + OUTCOME_HOLD_MS;
      if (outcome === 'added' || outcome === 'replaced') setScanPhase('added');
      else if (outcome === 'exists') setScanPhase('exists');
      else if (outcome === 'already-rejected') setScanPhase('already-rejected');
      else setScanPhase('mismatch');
    },
    [],
  );

  // Perbarui hitung mundur 5 detik selama ada kandidat yang menunggu.
  useEffect(() => {
    if (candidates.length === 0) return;
    const timer = setInterval(() => {
      const now = Date.now();
      if (trackerRef.current.expire(now)) {
        setCandidates([]);
        setMsLeft(0);
        if (now >= outcomeUntilRef.current) setScanPhase('empty');
      } else {
        setMsLeft(trackerRef.current.msLeft(now));
      }
    }, COUNTDOWN_TICK_MS);
    return () => clearInterval(timer);
  }, [candidates.length]);

  // Loop baca satu gambar pada satu waktu, selalu mengambil gambar terbaru dari video.
  useEffect(() => {
    if (!engineReady || camera.state.status !== 'scanning') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      });

    void (async () => {
      let failures = 0;
      while (!cancelled) {
        const engine = engineRef.current;
        const video = camera.videoRef.current;
        if (!engine || !video) {
          await wait(frameIntervalMs);
          continue;
        }
        let bitmap: ImageBitmap | null = null;
        const startedAt = Date.now();
        try {
          bitmap = await captureFrameRef.current(video, rotateRef.current);
        } catch {
          bitmap = null;
        }
        if (cancelled) {
          bitmap?.close?.();
          break;
        }
        if (!bitmap) {
          await wait(frameIntervalMs);
          continue;
        }
        // Bitmap dipindahkan ke worker (ukurannya jadi 0), jadi dibaca sebelum `recognize`.
        const { width, height } = bitmap;
        let words = null;
        try {
          words = await engine.recognize(bitmap);
        } catch {
          if (cancelled) break;
          failures += 1;
          if (failures >= RECOGNIZE_FAILURES_MAX) {
            engine.dispose();
            engineRef.current = null;
            setEngineReady(false);
            setEngineError('failed');
            break;
          }
          await wait(frameIntervalMs);
          continue;
        }
        failures = 0;
        if (cancelled) break;

        const now = Date.now();
        const tracker = trackerRef.current;
        if (words.length === 0) tracker.expire(now);
        onFrameRef.current?.({
          startedAt,
          ms: now - startedAt,
          width,
          height,
          idle: words.length === 0 && tracker.list().length === 0,
        });
        if (words.length === 0) {
          const list = tracker.list();
          setCandidates(list);
          setMsLeft(tracker.msLeft(now));
          if (list.length === 0 && now >= outcomeUntilRef.current) {
            setScanPhase('empty');
          }
        } else {
          const pair = readLabel(words, formatRef.current);
          if (pair === null) {
            tracker.expire(now);
            const list = tracker.list();
            setCandidates(list);
            setMsLeft(tracker.msLeft(now));
            if (list.length === 0 && now >= outcomeUntilRef.current) {
              setScanPhase('mismatch');
            }
          } else {
            const accepted = tracker.read(pair, now);
            const list = tracker.list();
            setCandidates(list);
            setMsLeft(tracker.msLeft(now));
            if (accepted !== null) {
              await submitAccepted(accepted);
            } else {
              outcomeUntilRef.current = 0;
              setScanPhase('reading');
            }
          }
        }

        if (!cancelled) await wait(frameIntervalMs);
      }
    })();

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [engineReady, camera.state.status, camera.videoRef, frameIntervalMs, submitAccepted]);

  const pick = useCallback(
    async (candidate: Candidate) => {
      const accepted = trackerRef.current.pick({
        username: candidate.username,
        password: candidate.password,
      });
      setCandidates([]);
      setMsLeft(0);
      await submitAccepted(accepted, true);
    },
    [submitAccepted],
  );

  const retry = useCallback(() => {
    if (engineError === 'failed') {
      setEngineAttempt((n) => n + 1);
    }
    if (camera.state.status === 'error') {
      camera.retry();
    }
  }, [engineError, camera]);

  let phase: OcrScanPhase;
  if (engineError === 'outdated') {
    phase = 'outdated';
  } else if (engineError === 'failed' || camera.state.status === 'error') {
    phase = 'error';
  } else if (!engineReady) {
    phase = 'loading-model';
  } else if (camera.state.status === 'loading') {
    phase = 'loading-camera';
  } else {
    phase = scanPhase;
  }

  const canRetry = phase === 'error';
  const statusText = PHASE_TEXT[phase];

  return {
    camera,
    phase,
    statusText,
    progress,
    candidates,
    msLeft,
    canRetry,
    retry,
    pick,
  };
}
