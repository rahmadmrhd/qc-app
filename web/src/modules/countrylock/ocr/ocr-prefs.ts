// Preferensi OCR Scan dan format label per Merk yang diingat lokal di komputer ini (tanpa pernah menyimpan sandi).

import {
  type Charset,
  DEFAULT_LABEL_FORMAT,
  type LabelFormat,
  labelFormatProblem,
} from '@countrylock/ocr/label-format';
import { useCallback, useEffect, useState } from 'react';

export const OCR_PREFS_KEY = 'qc.countrylock.ocr';
export const OCR_FORMAT_KEY = 'qc.countrylock.ocr.format';

export type OcrRotate = 0 | 90 | 180 | 270;

export interface OcrPrefs {
  enabled: boolean;
  cameraId: string;
  rotate: OcrRotate;
  /** Sumber scan; `phone` hanya berlaku bila sambungan ponsel tersedia (jembatan >= 33, sudah masuk). */
  source: 'computer' | 'phone';
}

const DEFAULT_OCR_PREFS: OcrPrefs = {
  enabled: false,
  cameraId: '',
  rotate: 0,
  source: 'computer',
};

function isRotate(value: unknown): value is OcrRotate {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

function isCharset(value: unknown): value is Charset {
  return value === 'upper' || value === 'mixed';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeOcrPrefs(raw: unknown): OcrPrefs {
  if (!isRecord(raw)) return { ...DEFAULT_OCR_PREFS };
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_OCR_PREFS.enabled,
    cameraId: typeof raw.cameraId === 'string' ? raw.cameraId : DEFAULT_OCR_PREFS.cameraId,
    rotate: isRotate(raw.rotate) ? raw.rotate : DEFAULT_OCR_PREFS.rotate,
    source: raw.source === 'phone' ? 'phone' : 'computer',
  };
}

export function loadOcrPrefs(): OcrPrefs {
  try {
    const raw = localStorage.getItem(OCR_PREFS_KEY);
    if (raw === null) return { ...DEFAULT_OCR_PREFS };
    return normalizeOcrPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_OCR_PREFS };
  }
}

function saveOcrPrefs(prefs: OcrPrefs): void {
  try {
    localStorage.setItem(OCR_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Penyimpanan penuh atau diblokir: preferensi tetap berlaku di memori selama sesi ini.
  }
}

const prefListeners = new Set<() => void>();

function emitOcrPrefs(): void {
  for (const listener of [...prefListeners]) listener();
}

export function useOcrPrefs(): [OcrPrefs, (patch: Partial<OcrPrefs>) => void] {
  const [prefs, setPrefs] = useState<OcrPrefs>(loadOcrPrefs);

  useEffect(() => {
    const sync = () => setPrefs(loadOcrPrefs());
    prefListeners.add(sync);
    window.addEventListener('storage', sync);
    return () => {
      prefListeners.delete(sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const update = useCallback((patch: Partial<OcrPrefs>) => {
    const next = normalizeOcrPrefs({ ...loadOcrPrefs(), ...patch });
    saveOcrPrefs(next);
    setPrefs(next);
    emitOcrPrefs();
  }, []);

  return [prefs, update];
}

function loadFormatMap(): Record<string, LabelFormat> {
  try {
    const raw = localStorage.getItem(OCR_FORMAT_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const out: Record<string, LabelFormat> = {};
    for (const [brandId, value] of Object.entries(parsed)) {
      if (!isRecord(value)) continue;
      if (
        typeof value.username !== 'string' ||
        typeof value.password !== 'string' ||
        !isCharset(value.charset)
      ) {
        continue;
      }
      const candidate: LabelFormat = {
        username: value.username,
        password: value.password,
        charset: value.charset,
      };
      if (labelFormatProblem(candidate) === null) {
        out[brandId] = candidate;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadLabelFormat(brandId: string): LabelFormat {
  if (!brandId) return { ...DEFAULT_LABEL_FORMAT };
  const map = loadFormatMap();
  return map[brandId] ? { ...map[brandId] } : { ...DEFAULT_LABEL_FORMAT };
}

export function saveLabelFormat(brandId: string, format: LabelFormat): void {
  if (!brandId) return;
  if (labelFormatProblem(format) !== null) return;
  const map = loadFormatMap();
  map[brandId] = {
    username: format.username,
    password: format.password,
    charset: format.charset,
  };
  try {
    localStorage.setItem(OCR_FORMAT_KEY, JSON.stringify(map));
  } catch {
    // Penyimpanan penuh atau diblokir: abaikan.
  }
}
