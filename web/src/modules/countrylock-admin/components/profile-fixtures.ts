/** Server palsu bersama untuk tes halaman Profil dan Pengaturan (tidak diimpor kode produksi). */
import type {
  ClBrandOptionDto,
  ClFileDetailDto,
  ClFirmwareDto,
  SaveClFileInput,
} from '@shared/contract';
import { type ClSettings, SETTINGS_PATH } from '@shared/countrylock-bundle';
import { defaultProfile, defaultSettings } from '../lib/default-settings';

export const SETTINGS_UPDATED_AT = '2026-11-28T01:00:00.000Z';

export function profileSettings(): ClSettings {
  return {
    ...defaultSettings(),
    profiles: [
      defaultProfile('b-mikrotik', 'mikrotik'),
      { ...defaultProfile('b-ruijie', 'ubiquiti'), username: 'ruijie', password: 'pabrik' },
    ],
  };
}

function firmware(id: string, brandId: string, code: string): ClFirmwareDto {
  return {
    id,
    brandId,
    brandName: brandId,
    code,
    label: `Label ${code}`,
    scriptPath: null,
    sort: 0,
    inUseCount: 0,
    updatedAt: SETTINGS_UPDATED_AT,
  };
}

export function profileServer() {
  const state = {
    /** `null` = `settings.json` belum ada. */
    text: JSON.stringify(profileSettings()) as string | null,
    headRev: 2,
    updatedAt: SETTINGS_UPDATED_AT,
    brands: [
      { id: 'b-mikrotik', name: 'Mikrotik', status: 'active' },
      { id: 'b-ruijie', name: 'Ruijie', status: 'active' },
      { id: 'b-ubiquiti', name: 'Ubiquiti', status: 'active' },
      { id: 'b-lain', name: 'Merk Lain', status: 'active' },
    ] as ClBrandOptionDto[],
    firmwares: [
      firmware('f1', 'b-ruijie', 'AC'),
      firmware('f2', 'b-ruijie', 'AX'),
      firmware('f3', 'b-mikrotik', 'ROS'),
    ],
    saves: [] as SaveClFileInput[],
    gets: 0,
    saveError: null as Error | null,
    /** Selama diisi, daftar firmware gagal dimuat. */
    firmwaresError: null as Error | null,
    /** Selama diisi, pembacaan Merk (nama dan pencarian) gagal. */
    brandsError: null as Error | null,
  };
  const detail = (): ClFileDetailDto => ({
    id: 'set1',
    path: SETTINGS_PATH,
    role: 'settings',
    kind: 'text',
    headRev: state.headRev,
    size: state.text?.length ?? 0,
    sha256: 'a'.repeat(64),
    updatedAt: state.updatedAt,
    updatedBy: 'x',
    removed: false,
    text: state.text,
  });
  const handle = async (id: string, input: unknown): Promise<unknown> => {
    if (id === 'clFiles.list') return state.text === null ? [] : [detail()];
    if (id === 'clFiles.get') {
      state.gets += 1;
      return detail();
    }
    if (id === 'clFirmwares.list') {
      if (state.firmwaresError) throw state.firmwaresError;
      return state.firmwares;
    }
    if (id === 'clBrands.options') {
      if (state.brandsError) throw state.brandsError;
      const { ids, query } = (input ?? {}) as { ids?: string[]; query?: string };
      const needle = (query ?? '').toLowerCase();
      const items = state.brands.filter((row) =>
        ids ? ids.includes(row.id) : row.name.toLowerCase().includes(needle),
      );
      return { items, next: null };
    }
    if (id === 'clFiles.save') {
      const save = input as SaveClFileInput;
      state.saves.push(save);
      if (state.saveError) throw state.saveError;
      state.text = save.text;
      state.headRev += 1;
      return detail();
    }
    if (id === 'activity.list') return { items: [], next: null };
    throw new Error(`rute tak dikenal: ${id}`);
  };
  const savedSettings = (at = 0): ClSettings =>
    JSON.parse(state.saves[at]?.text ?? '') as ClSettings;
  return { state, handle, savedSettings };
}
