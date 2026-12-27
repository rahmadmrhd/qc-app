import { beforeEach, expect, test } from 'vitest';
import {
  clampSizes,
  DEFAULT_LAYOUT,
  layoutKey,
  loadLayout,
  PRESETS,
  parseLayoutPrefs,
  saveLayout,
  withPreset,
  withSizes,
} from './layout-prefs';

beforeEach(() => localStorage.clear());

test('data rusak, berversi tak dikenal, atau berukuran di luar batas menghasilkan susunan bawaan tanpa melempar', () => {
  for (const raw of [
    null,
    undefined,
    'x',
    42,
    [],
    {},
    { v: 2 },
    { v: 1, sizes: { panel: 9999 } },
  ]) {
    expect(parseLayoutPrefs(raw)).toEqual(DEFAULT_LAYOUT);
  }
  expect(parseLayoutPrefs({ v: 1, sizes: { panel: Number.NaN, bottom: -5, multi: 'a' } })).toEqual(
    DEFAULT_LAYOUT,
  );
});

test('bidang rusak jatuh ke bawaan sendiri-sendiri; bidang sah dipertahankan', () => {
  const parsed = parseLayoutPrefs({
    v: 1,
    preset: 'Tidak ada',
    showPanel: false,
    showBottom: 'ya',
    showStatus: false,
    sizes: { panel: 350, bottom: 9999, multi: 0.5 },
    bottomTab: 'log',
  });
  expect(parsed).toEqual({
    v: 1,
    preset: 'Standar',
    showPanel: false,
    showBottom: true,
    showStatus: false,
    showWeb: true,
    sizes: { panel: 350, bottom: 230, multi: 0.5 },
    bottomTab: 'log',
  });
});

test('showWeb bawaan true; bidang rusak atau tak ada jatuh ke bawaan itu', () => {
  expect(DEFAULT_LAYOUT.showWeb).toBe(true);
  expect(parseLayoutPrefs({ v: 1, showWeb: 'x' }).showWeb).toBe(true);
  expect(parseLayoutPrefs({ v: 1 }).showWeb).toBe(true);
  expect(parseLayoutPrefs({ v: 1, showWeb: false }).showWeb).toBe(false);
});

test('preset Fokus penampil: tanpa panel kontrol dan panel bawah 110; melipat sidebar aplikasi', () => {
  const focus = withPreset(DEFAULT_LAYOUT, 'Fokus penampil');
  expect(focus.preset).toBe('Fokus penampil');
  expect(focus.showPanel).toBe(false);
  expect(focus.sizes.bottom).toBe(110);
  expect(PRESETS['Fokus penampil'].collapseAppSidebar).toBe(true);
  expect(PRESETS.Standar.collapseAppSidebar).toBeUndefined();
  const compact = withPreset(DEFAULT_LAYOUT, 'Ringkas');
  expect(compact.showBottom).toBe(false);
  expect(compact.showPanel).toBe(true);
});

test('preset mempertahankan tab panel bawah dan rasio Multi pengguna', () => {
  const current = {
    ...DEFAULT_LAYOUT,
    bottomTab: 'draft' as const,
    sizes: { ...DEFAULT_LAYOUT.sizes, multi: 0.7 },
  };
  const next = withPreset(current, 'Standar');
  expect(next.bottomTab).toBe('draft');
  expect(next.sizes.multi).toBe(0.7);
});

test('layoutKey per akun: email huruf kecil, tanpa login memakai anon', () => {
  expect(layoutKey('A@B.com')).toBe('qc.countrylock.layout:a@b.com');
  expect(layoutKey(null)).toBe('qc.countrylock.layout:anon');
  expect(layoutKey('  ')).toBe('qc.countrylock.layout:anon');
});

test('dua akun menyimpan susunan berbeda dan tidak saling membaca', () => {
  saveLayout('a@x.com', withPreset(DEFAULT_LAYOUT, 'Ringkas'));
  saveLayout('b@x.com', withPreset(DEFAULT_LAYOUT, 'Fokus penampil'));
  expect(loadLayout('a@x.com').preset).toBe('Ringkas');
  expect(loadLayout('A@X.com').preset).toBe('Ringkas');
  expect(loadLayout('b@x.com').preset).toBe('Fokus penampil');
  expect(loadLayout('c@x.com')).toEqual(DEFAULT_LAYOUT);
  expect(loadLayout(null)).toEqual(DEFAULT_LAYOUT);
});

test('loadLayout tahan JSON rusak dan penyimpanan yang melempar', () => {
  localStorage.setItem(layoutKey('a@x.com'), '{rusak');
  expect(loadLayout('a@x.com')).toEqual(DEFAULT_LAYOUT);
  const original = Storage.prototype.getItem;
  Storage.prototype.getItem = () => {
    throw new Error('diblokir');
  };
  try {
    expect(loadLayout('a@x.com')).toEqual(DEFAULT_LAYOUT);
  } finally {
    Storage.prototype.getItem = original;
  }
});

test('saveLayout tidak melempar saat penyimpanan penuh', () => {
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = () => {
    throw new Error('penuh');
  };
  try {
    expect(() => saveLayout('a@x.com', DEFAULT_LAYOUT)).not.toThrow();
  } finally {
    Storage.prototype.setItem = original;
  }
});

test('kunci lama qc.countrylock.workbench ({viewerOpen:false}) diabaikan dan tidak merusak susunan baru', () => {
  localStorage.setItem('qc.countrylock.workbench', JSON.stringify({ viewerOpen: false }));
  expect(loadLayout('a@x.com')).toEqual(DEFAULT_LAYOUT);
  expect(parseLayoutPrefs({ viewerOpen: false })).toEqual(DEFAULT_LAYOUT);
});

test('withSizes menjepit ukuran, menamai Kustom, dan mengabaikan beda di bawah ambang', () => {
  const resized = withSizes(DEFAULT_LAYOUT, { panel: 9999, bottom: 10 });
  expect(resized?.sizes).toEqual({ panel: 480, bottom: 90, multi: 0.58 });
  expect(resized?.preset).toBe('Kustom');
  expect(withSizes(DEFAULT_LAYOUT, { panel: 300.4, multi: 0.581 })).toBeNull();
  expect(withSizes(DEFAULT_LAYOUT, {})).toBeNull();
});

test('clampSizes membuang nilai bukan angka dan membulatkan piksel', () => {
  expect(clampSizes({ panel: 301.6, bottom: Number.NaN, multi: 0.9 })).toEqual({
    panel: 302,
    multi: 0.8,
  });
});

test('tab Data perangkat yang tersimpan lama jatuh ke Hasil inject', () => {
  expect(parseLayoutPrefs({ v: 1, bottomTab: 'data' }).bottomTab).toBe('hasil');
});

test('panel kontrol minimal 300px: nilai lama yang lebih sempit kembali ke bawaan', () => {
  expect(parseLayoutPrefs({ v: 1, sizes: { panel: 240 } }).sizes.panel).toBe(300);
  expect(clampSizes({ panel: 228 }).panel).toBe(300);
});
