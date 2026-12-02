import {
  type BrandConfig,
  ConfigError,
  type CountryLockConfig,
  parseConfig,
} from '@countrylock/config';
import type { ImportClInput } from '@shared/contract';
import {
  type ClDriver,
  type ClProfile,
  type ClSettings,
  validateClPath,
} from '@shared/countrylock-bundle';

const DRIVERS: readonly ClDriver[] = ['mikrotik', 'ubiquiti'];

/**
 * Id Merk (Data Item) yang dipilih admin untuk tiap driver config.QC lama; `config.QC` hanya mengenal dua driver tetap,
 * jadi identitas Merk-nya harus dipilih. Nilai kosong = belum dipilih (permintaan belum boleh dikirim).
 */
export type LegacyBrandIds = Record<ClDriver, string>;
const FALLBACK_BRIDGE = 'bridge1';

/** Jaringan komputer operator: tidak ada di `config.QC`, jadi harus diisi admin (keputusan pemilik 2026-11-28). */
export type ClNetwork = ClSettings['network'];

/** Permintaan impor tanpa `network` (diisi admin lewat `withNetwork`); belum dipecah. */
export type LegacyImportRequest = Omit<ImportClInput, 'settings'> & {
  settings: Omit<ClSettings, 'network'>;
};

export interface LegacyParseResult {
  /** Permintaan impor (tanpa jaringan); `null` bila `config.QC` tidak dapat dipakai sama sekali. */
  request: LegacyImportRequest | null;
  /** Hal yang perlu diperhatikan admin sebelum mengimpor (bukan penghalang kecuali `request` null). */
  problems: string[];
  /** Keterangan saja (mis. data lama yang memang tidak dibawa). */
  notes: string[];
}

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

export interface NetworkInput {
  computerIp: string;
  prefix: string;
}

export type NetworkCheck =
  | { ok: true; network: ClNetwork }
  | { ok: false; ipError: string | null; prefixError: string | null };

/** Memvalidasi isian jaringan: IP komputer IPv4 sah dan prefix bilangan bulat 1-32 (aturan yang sama dengan server). */
export function validateNetwork(input: NetworkInput): NetworkCheck {
  const computerIp = input.computerIp.trim();
  const prefix = input.prefix.trim();
  const ipError =
    computerIp === ''
      ? 'IP komputer wajib diisi'
      : isIpv4(computerIp)
        ? null
        : 'IP komputer bukan alamat IPv4 yang sah';
  const prefixLength = /^\d{1,2}$/.test(prefix) ? Number(prefix) : Number.NaN;
  const prefixError =
    prefix === ''
      ? 'Panjang prefix wajib diisi'
      : prefixLength >= 1 && prefixLength <= 32
        ? null
        : 'Panjang prefix harus bilangan bulat 1-32';
  if (ipError !== null || prefixError !== null) return { ok: false, ipError, prefixError };
  return { ok: true, network: { computerIp, prefixLength } };
}

/** Menggabungkan jaringan hasil isian admin ke permintaan impor utuh. */
export function withNetwork(request: LegacyImportRequest, network: ClNetwork): ImportClInput {
  return { ...request, settings: { ...request.settings, network } };
}

function baseName(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return slash < 0 ? path : path.slice(slash + 1);
}

/**
 * Membuang karakter `)` yang berada DI LUAR string JSON (nilai di dalam string, mis. kunci SSH yang kebetulan berisi
 * `)`, tidak disentuh). Mengembalikan teks bersih dan nomor baris tiap `)` yang dibuang.
 */
function stripStrayParens(text: string): { cleaned: string; lines: number[] } {
  let out = '';
  let inString = false;
  let escaped = false;
  let line = 1;
  const lines: number[] = [];
  for (const char of text) {
    if (char === '\n') line += 1;
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    if (char === ')') {
      lines.push(line);
      continue;
    }
    out += char;
  }
  return { cleaned: out, lines };
}

type ProfileBody = Omit<ClProfile, 'brandId'>;

function defaultBrand(brand: ClDriver, config: CountryLockConfig): ProfileBody {
  const bridge = config.server.interfaceBridge || FALLBACK_BRIDGE;
  const mode = {
    ip: '',
    ipServer: config.server.ip,
    connectVia: 'Target' as const,
    interfaceBridge: bridge,
  };
  return brand === 'mikrotik'
    ? {
        driver: 'mikrotik',
        username: 'admin',
        password: '',
        web: 'http://{ip}/',
        modes: { single: mode, multi: mode },
      }
    : {
        driver: 'ubiquiti',
        username: 'ubnt',
        password: 'ubnt',
        web: 'https://{ip}/',
        modes: { single: mode, multi: mode },
      };
}

function mapBrand(driver: ClDriver, brand: BrandConfig): ProfileBody {
  return {
    driver,
    username: brand.username,
    password: brand.password,
    web: brand.web,
    modes: {
      single: {
        ip: brand.single.ip,
        ipServer: brand.single.ipServer,
        connectVia: brand.single.connectVia,
        interfaceBridge: brand.single.interfaceBridge,
      },
      multi: {
        ip: '',
        ipServer: brand.multi.ipServer,
        connectVia: brand.multi.connectVia,
        interfaceBridge: brand.multi.interfaceBridge,
      },
    },
  };
}

function parseOrFail(configText: string): {
  parsed: { config: CountryLockConfig; warnings: string[] } | null;
  problems: string[];
} {
  const problems: string[] = [];
  const attempt = (text: string) => {
    try {
      return parseConfig(text);
    } catch (error) {
      if (error instanceof ConfigError) return error;
      throw error;
    }
  };
  let result = attempt(configText);
  if (result instanceof ConfigError) {
    // JSON rusak: coba buang `)` nyasar di luar string (salah ketik yang pernah ada di config.QC lama).
    const { cleaned, lines } = stripStrayParens(configText);
    if (lines.length > 0) {
      const retry = attempt(cleaned);
      if (!(retry instanceof ConfigError)) {
        result = retry;
        problems.push(
          `config.QC memuat karakter ")" nyasar di luar string (baris ${lines.join(', ')}); dibuang saat impor. Periksa hasilnya.`,
        );
      }
    }
  }
  if (result instanceof ConfigError) {
    return { parsed: null, problems: [`${result.message}`] };
  }
  return { parsed: result, problems };
}

/**
 * Memetakan `config.QC` lama dan berkas skrip terpilih ke permintaan impor (spek §5.2, impor sekali pakai). Skrip dicocokkan
 * dengan firmware lewat nama berkas (tak peka huruf besar/kecil) dan diberi jalur `<folder>/<berkas>`; skrip yang tak
 * dirujuk firmware mana pun dilewati. `sshKeys`, `version`, dan daftar interface lama tidak dibawa (spek §5.2). IP komputer
 * tidak ada di `config.QC` dan TIDAK ditebak: admin mengisinya di halaman impor (`validateNetwork`, `withNetwork`).
 */
export function parseLegacyConfig(
  configText: string,
  files: readonly { path: string; text: string }[],
  brandIds: LegacyBrandIds,
): LegacyParseResult {
  const { parsed, problems } = parseOrFail(configText);
  if (!parsed) return { request: null, problems, notes: [] };
  const { config, warnings } = parsed;
  if (!isIpv4(config.server.ip)) {
    return {
      request: null,
      problems: [...problems, `server.ip "${config.server.ip}" bukan alamat IPv4 yang sah`],
      notes: [],
    };
  }

  const notes = warnings.filter((warning) => /sshKeys/.test(warning));
  for (const warning of warnings) {
    if (!/sshKeys/.test(warning)) problems.push(`config.QC: ${warning}`);
  }

  // Berkas bernama sama (mis. dari dua folder lama) dikelompokkan: isi sama = satu berkas, isi berbeda = ambigu.
  const byName = new Map<string, { path: string; text: string }[]>();
  for (const file of files) {
    const key = baseName(file.path).toLowerCase();
    const group = byName.get(key) ?? [];
    if (!group.some((existing) => existing.text === file.text)) group.push(file);
    byName.set(key, group);
  }
  const reportedAmbiguous = new Set<string>();
  const used = new Set<string>();
  const scripts: ImportClInput['scripts'] = [];
  const firmwares: ImportClInput['firmwares'] = [];
  const scriptPaths = new Set<string>();

  for (const brand of DRIVERS) {
    const brandConfig = config.brands[brand];
    if (!brandConfig) continue;
    const folder =
      brandConfig.folder.trim() === '' ? brand.toUpperCase() : brandConfig.folder.trim();
    for (const firmware of brandConfig.firmware) {
      let scriptPath: string | null = null;
      if (firmware.file === '') {
        problems.push(`Firmware ${firmware.code} (${brand}) tidak punya berkas skrip di config.QC`);
      } else {
        const nameKey = baseName(firmware.file).toLowerCase();
        const candidates = byName.get(nameKey) ?? [];
        const match = candidates.length === 1 ? candidates[0] : undefined;
        const candidate = `${folder}/${firmware.file}`;
        const pathProblem = validateClPath(candidate);
        if (pathProblem !== null) {
          problems.push(
            `Firmware ${firmware.code}: jalur skrip "${candidate}" tidak sah (${pathProblem})`,
          );
        } else if (candidates.length > 1) {
          used.add(nameKey);
          if (!reportedAmbiguous.has(nameKey)) {
            reportedAmbiguous.add(nameKey);
            problems.push(
              `Berkas ${baseName(firmware.file)} dipilih lebih dari satu kali dengan isi berbeda (mis. dari dua folder); tidak dapat ditentukan mana yang dipakai, jadi firmware yang merujuknya diimpor tanpa skrip. Pilih ulang hanya satu versinya.`,
            );
          }
        } else if (!match) {
          problems.push(
            `Skrip ${firmware.file} untuk firmware ${firmware.code} (${brand}) tidak ada di berkas yang dipilih`,
          );
        } else {
          scriptPath = candidate;
          used.add(baseName(match.path).toLowerCase());
          if (!scriptPaths.has(candidate)) {
            scriptPaths.add(candidate);
            scripts.push({ path: candidate, text: match.text, brandId: brandIds[brand] });
          }
        }
      }
      firmwares.push({
        brandId: brandIds[brand],
        code: firmware.code,
        label: firmware.label,
        scriptPath,
      });
    }
  }

  for (const file of files) {
    if (!used.has(baseName(file.path).toLowerCase())) {
      problems.push(
        `Berkas ${baseName(file.path)} tidak dirujuk firmware mana pun di config.QC; dilewati`,
      );
    }
  }

  const routerIp = config.server.ip;
  const settings: LegacyImportRequest['settings'] = {
    schema: 2,
    router: {
      ip: routerIp,
      username: config.server.username,
      password: config.server.password,
      interfaceBridge: config.server.interfaceBridge || FALLBACK_BRIDGE,
    },
    // Selalu dua profil (satu per driver); driver yang tak ada di config.QC memakai nilai bawaan.
    profiles: DRIVERS.map((driver) => ({
      brandId: brandIds[driver],
      ...(config.brands[driver]
        ? mapBrand(driver, config.brands[driver])
        : defaultBrand(driver, config)),
    })),
  };
  return { request: { settings, scripts, firmwares }, problems, notes };
}
