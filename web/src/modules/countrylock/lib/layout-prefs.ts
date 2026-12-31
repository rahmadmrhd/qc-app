// Susunan ruang kerja Country Lock yang diingat per akun di komputer ini: panel mana yang tampil, ukurannya, dan tab
// panel bawah. Penyimpanan bisa tidak tersedia atau berisi data rusak/berversi lain: semuanya dibungkus try/catch dan
// diparse defensif per bidang (bidang tak sah jatuh ke bawaan, tidak melempar).

export type PresetName = 'Standar' | 'Fokus penampil' | 'Ringkas' | 'Kustom';
export type BottomTab = 'hasil' | 'log' | 'draft' | 'terminal';

export interface LayoutPrefs {
  v: 1;
  preset: PresetName;
  showPanel: boolean;
  showBottom: boolean;
  showStatus: boolean;
  /** Panel web (penampil/tabel Multi) di kolom tengah; Tunggal saja yang bisa melipatnya (§5.3 (g)). */
  showWeb: boolean;
  /** `panel` dan `bottom` dalam piksel; `multi` = rasio lebar tabel perangkat terhadap editor (Multi). */
  sizes: { panel: number; bottom: number; multi: number };
  bottomTab: BottomTab;
}

export const SIZE_LIMITS = {
  // Di bawah 300px field dua kolom (Tipe/Firmware, BU/Lokasi) melipat (keputusan pemilik 2026-12-27).
  panel: { min: 300, max: 480 },
  bottom: { min: 90, max: 420 },
  multi: { min: 0.4, max: 0.8 },
} as const;

export const DEFAULT_LAYOUT: LayoutPrefs = {
  v: 1,
  preset: 'Standar',
  showPanel: true,
  showBottom: true,
  showStatus: true,
  showWeb: true,
  sizes: { panel: 300, bottom: 230, multi: 0.58 },
  bottomTab: 'hasil',
};

export type NamedPreset = Exclude<PresetName, 'Kustom'>;

/** Preset = potongan susunan. `collapseAppSidebar`: preset juga melipat sidebar aplikasi ke rel (diterapkan halaman). */
export type PresetDef = Partial<LayoutPrefs> & { collapseAppSidebar?: boolean };

export const PRESETS: Record<NamedPreset, PresetDef> = {
  Standar: {
    showPanel: true,
    showBottom: true,
    showStatus: true,
    sizes: { ...DEFAULT_LAYOUT.sizes },
  },
  'Fokus penampil': {
    showPanel: false,
    showBottom: true,
    showStatus: true,
    sizes: { ...DEFAULT_LAYOUT.sizes, bottom: 110 },
    collapseAppSidebar: true,
  },
  Ringkas: {
    showPanel: true,
    showBottom: false,
    showStatus: true,
    sizes: { ...DEFAULT_LAYOUT.sizes },
  },
};

const PRESET_NAMES: readonly PresetName[] = ['Standar', 'Fokus penampil', 'Ringkas', 'Kustom'];
// Tab `data` lama (sudah digabung ke `hasil`) jatuh ke bawaan `hasil`.
const BOTTOM_TABS: readonly BottomTab[] = ['hasil', 'log', 'draft', 'terminal'];

export const LAYOUT_KEY_PREFIX = 'qc.countrylock.layout:';

/** Kunci per akun (email huruf kecil); tanpa login = satu kunci bersama `anon`. */
export function layoutKey(email: string | null): string {
  const id = (email ?? '').trim().toLowerCase();
  return `${LAYOUT_KEY_PREFIX}${id === '' ? 'anon' : id}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Angka berhingga di dalam batas; selain itu bawaan (bukan dijepit: data rusak = susunan bawaan). */
function inRangeOr(value: unknown, limit: { min: number; max: number }, fallback: number): number {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= limit.min &&
    value <= limit.max
    ? value
    : fallback;
}

/** Parse defensif: apa pun yang bukan susunan `v: 1` yang sah menghasilkan bawaan (bidang rusak saja yang jatuh ke bawaan). */
export function parseLayoutPrefs(raw: unknown): LayoutPrefs {
  if (!isRecord(raw) || raw.v !== 1) return cloneDefault();
  const sizes = isRecord(raw.sizes) ? raw.sizes : {};
  const preset = PRESET_NAMES.find((name) => name === raw.preset);
  const bottomTab = BOTTOM_TABS.find((tab) => tab === raw.bottomTab);
  return {
    v: 1,
    preset: preset ?? DEFAULT_LAYOUT.preset,
    showPanel: boolOr(raw.showPanel, DEFAULT_LAYOUT.showPanel),
    showBottom: boolOr(raw.showBottom, DEFAULT_LAYOUT.showBottom),
    showStatus: boolOr(raw.showStatus, DEFAULT_LAYOUT.showStatus),
    showWeb: boolOr(raw.showWeb, DEFAULT_LAYOUT.showWeb),
    sizes: {
      panel: inRangeOr(sizes.panel, SIZE_LIMITS.panel, DEFAULT_LAYOUT.sizes.panel),
      bottom: inRangeOr(sizes.bottom, SIZE_LIMITS.bottom, DEFAULT_LAYOUT.sizes.bottom),
      multi: inRangeOr(sizes.multi, SIZE_LIMITS.multi, DEFAULT_LAYOUT.sizes.multi),
    },
    bottomTab: bottomTab ?? DEFAULT_LAYOUT.bottomTab,
  };
}

function cloneDefault(): LayoutPrefs {
  return { ...DEFAULT_LAYOUT, sizes: { ...DEFAULT_LAYOUT.sizes } };
}

export function loadLayout(email: string | null): LayoutPrefs {
  try {
    const text = localStorage.getItem(layoutKey(email));
    if (text === null) return cloneDefault();
    return parseLayoutPrefs(JSON.parse(text));
  } catch {
    // Penyimpanan tak tersedia atau isinya bukan JSON: pakai bawaan.
    return cloneDefault();
  }
}

export function saveLayout(email: string | null, prefs: LayoutPrefs): void {
  try {
    localStorage.setItem(layoutKey(email), JSON.stringify(prefs));
  } catch {
    // Penyimpanan penuh atau diblokir: susunan tidak diingat.
  }
}

function clamp(value: number, limit: { min: number; max: number }): number {
  return Math.min(limit.max, Math.max(limit.min, value));
}

/** Jepit ukuran ke batasnya (piksel dibulatkan). Dipakai saat ukuran datang dari seretan pembatas. */
export function clampSizes(sizes: Partial<LayoutPrefs['sizes']>): Partial<LayoutPrefs['sizes']> {
  const out: Partial<LayoutPrefs['sizes']> = {};
  if (typeof sizes.panel === 'number' && Number.isFinite(sizes.panel)) {
    out.panel = Math.round(clamp(sizes.panel, SIZE_LIMITS.panel));
  }
  if (typeof sizes.bottom === 'number' && Number.isFinite(sizes.bottom)) {
    out.bottom = Math.round(clamp(sizes.bottom, SIZE_LIMITS.bottom));
  }
  if (typeof sizes.multi === 'number' && Number.isFinite(sizes.multi)) {
    out.multi = Math.round(clamp(sizes.multi, SIZE_LIMITS.multi) * 1000) / 1000;
  }
  return out;
}

/** Susunan hasil menerapkan preset: bendera dan ukuran preset; tab panel bawah dan rasio Multi tetap. */
export function withPreset(current: LayoutPrefs, name: NamedPreset): LayoutPrefs {
  const def = PRESETS[name];
  return {
    ...current,
    preset: name,
    showPanel: def.showPanel ?? DEFAULT_LAYOUT.showPanel,
    showBottom: def.showBottom ?? DEFAULT_LAYOUT.showBottom,
    showStatus: def.showStatus ?? DEFAULT_LAYOUT.showStatus,
    sizes: {
      panel: def.sizes?.panel ?? DEFAULT_LAYOUT.sizes.panel,
      bottom: def.sizes?.bottom ?? DEFAULT_LAYOUT.sizes.bottom,
      multi: current.sizes.multi,
    },
  };
}

/** Beda ukuran di bawah ambang ini dianggap sama (pembulatan piksel/persen dari pustaka panel), supaya tak menandai Kustom. */
const SIZE_EPSILON = { panel: 1, bottom: 1, multi: 0.005 } as const;

/** Terapkan potongan ukuran; `null` bila tak ada yang benar-benar berubah. */
export function withSizes(
  current: LayoutPrefs,
  patch: Partial<LayoutPrefs['sizes']>,
): LayoutPrefs | null {
  const clamped = clampSizes(patch);
  const next = { ...current.sizes };
  let changed = false;
  for (const key of ['panel', 'bottom', 'multi'] as const) {
    const value = clamped[key];
    if (value === undefined) continue;
    if (Math.abs(value - next[key]) >= SIZE_EPSILON[key]) {
      next[key] = value;
      changed = true;
    }
  }
  return changed ? { ...current, sizes: next, preset: 'Kustom' } : null;
}
