import { DEFAULT_LABEL_FORMAT, type LabelFormat } from '@countrylock/ocr/label-format';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  loadLabelFormat,
  OCR_FORMAT_KEY,
  OCR_PREFS_KEY,
  saveLabelFormat,
  useOcrPrefs,
} from './ocr-prefs';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('useOcrPrefs', () => {
  test('mengembalikan nilai bawaan dan menyimpan perubahan ke qc.countrylock.ocr', () => {
    const first = renderHook(() => useOcrPrefs());
    expect(first.result.current[0]).toEqual({
      enabled: false,
      cameraId: '',
      rotate: 0,
      source: 'computer',
    });

    act(() => first.result.current[1]({ enabled: true, cameraId: 'cam-2', rotate: 90 }));
    expect(first.result.current[0]).toEqual({
      enabled: true,
      cameraId: 'cam-2',
      rotate: 90,
      source: 'computer',
    });

    const stored = JSON.parse(localStorage.getItem(OCR_PREFS_KEY) ?? 'null');
    expect(stored).toEqual({ enabled: true, cameraId: 'cam-2', rotate: 90, source: 'computer' });

    const second = renderHook(() => useOcrPrefs());
    expect(second.result.current[0]).toEqual({
      enabled: true,
      cameraId: 'cam-2',
      rotate: 90,
      source: 'computer',
    });
  });

  test('data rusak atau rotasi tak sah di localStorage jatuh ke bawaan', () => {
    localStorage.setItem(OCR_PREFS_KEY, '{rusak');
    const bad = renderHook(() => useOcrPrefs());
    expect(bad.result.current[0]).toEqual({
      enabled: false,
      cameraId: '',
      rotate: 0,
      source: 'computer',
    });

    localStorage.setItem(
      OCR_PREFS_KEY,
      JSON.stringify({ enabled: true, cameraId: 123, rotate: 45 }),
    );
    const partial = renderHook(() => useOcrPrefs());
    expect(partial.result.current[0]).toEqual({
      enabled: true,
      cameraId: '',
      rotate: 0,
      source: 'computer',
    });
  });

  test('perubahan di satu pemanggil langsung menyinkronkan pemanggil lain', () => {
    const a = renderHook(() => useOcrPrefs());
    const b = renderHook(() => useOcrPrefs());
    act(() => a.result.current[1]({ enabled: true, rotate: 270 }));
    expect(b.result.current[0]).toEqual({
      enabled: true,
      cameraId: '',
      rotate: 270,
      source: 'computer',
    });
  });
});

describe('loadLabelFormat / saveLabelFormat', () => {
  test('format tersimpan per Merk di qc.countrylock.ocr.format dan tetap terpisah saat ganti Merk', () => {
    expect(loadLabelFormat('brand-mikrotik')).toEqual(DEFAULT_LABEL_FORMAT);

    const mikrotikFmt: LabelFormat = {
      username: 'admin',
      password: '{pwd|pass}',
      charset: 'mixed',
    };
    const ubntFmt: LabelFormat = {
      username: '{user}',
      password: '{key}',
      charset: 'upper',
    };

    saveLabelFormat('brand-mikrotik', mikrotikFmt);
    saveLabelFormat('brand-ubiquiti', ubntFmt);

    expect(loadLabelFormat('brand-mikrotik')).toEqual(mikrotikFmt);
    expect(loadLabelFormat('brand-ubiquiti')).toEqual(ubntFmt);
    expect(loadLabelFormat('brand-lain')).toEqual(DEFAULT_LABEL_FORMAT);
  });

  test('format rusak di localStorage jatuh ke DEFAULT_LABEL_FORMAT', () => {
    localStorage.setItem(OCR_FORMAT_KEY, 'bukan-json');
    expect(loadLabelFormat('brand-mikrotik')).toEqual(DEFAULT_LABEL_FORMAT);

    localStorage.setItem(
      OCR_FORMAT_KEY,
      JSON.stringify({
        'brand-mikrotik': { username: 'admin', password: 'tanpa-kurung', charset: 'upper' },
      }),
    );
    expect(loadLabelFormat('brand-mikrotik')).toEqual(DEFAULT_LABEL_FORMAT);
  });
});
