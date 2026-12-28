import { describe, expect, test } from 'bun:test';
import {
  BRAND_ID_MAX,
  CL_BINARY_MAX_BYTES,
  CL_FILES_MAX,
  CL_TEXT_MAX_BYTES,
  type ClManifest,
} from './countrylock-bundle';
import {
  manifestNeedsNewerApp,
  parseClManifest,
  SUPPORTED_MANIFEST_SCHEMA,
} from './countrylock-manifest';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);

function minimal(): ClManifest {
  return {
    schema: 2,
    minApp: '0.0.0',
    number: 1,
    computerHash: HASH_A,
    routerHash: HASH_B,
    files: [{ path: 'settings.json', role: 'settings', sha256: HASH_C, size: 120 }],
    firmwares: [{ brandId: 'brand-1', code: 'v7', label: 'RouterOS 7', scriptPath: null }],
  };
}

function full(): ClManifest {
  return {
    schema: 2,
    minApp: '0.1.0',
    number: 7,
    computerHash: HASH_A,
    routerHash: HASH_B,
    files: [
      { path: 'settings.json', role: 'settings', sha256: HASH_C, size: 120 },
      { path: 'scripts/mikrotik/v7.rsc', role: 'script', sha256: HASH_A, size: 900 },
      { path: 'router/fw.npk', role: 'router', sha256: HASH_B, size: 5_000_000 },
    ],
    firmwares: [
      {
        brandId: 'brand-1',
        code: 'v7',
        label: 'RouterOS 7',
        scriptPath: 'scripts/mikrotik/v7.rsc',
      },
      { brandId: 'brand-1', code: 'v6', label: 'RouterOS 6', scriptPath: null },
      { brandId: 'brand-2', code: 'v7', label: 'AirOS', scriptPath: null },
    ],
  };
}

type Mutable = Record<string, unknown>;

function reject(
  mutate: (m: Mutable) => void,
  reason: 'invalid' | 'unsupported-schema' = 'invalid',
  base: () => ClManifest = full,
): void {
  const m = JSON.parse(JSON.stringify(base())) as Mutable;
  mutate(m);
  const result = parseClManifest(JSON.stringify(m));
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).toBe(reason);
    expect(result.error).not.toBe('');
  }
}

describe('parseClManifest', () => {
  test('hanya skema 2 yang didukung', () => {
    expect(SUPPORTED_MANIFEST_SCHEMA).toBe(2);
  });

  test('menerima manifest minimal dan lengkap', () => {
    const a = parseClManifest(JSON.stringify(minimal()));
    expect(a.ok).toBe(true);
    const b = parseClManifest(JSON.stringify(full()));
    expect(b).toEqual({ ok: true, manifest: full() });
  });

  test('bidang parallel pada firmware tidak dikenal dan diabaikan', () => {
    const m = JSON.parse(JSON.stringify(full())) as {
      firmwares: Record<string, unknown>[];
    };
    m.firmwares[0] = { ...m.firmwares[0], parallel: true };
    const result = parseClManifest(JSON.stringify(m));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.firmwares[0]).not.toHaveProperty('parallel');
  });

  test('menolak yang bukan JSON atau bukan objek', () => {
    for (const source of ['', '{', 'null', '[]', '"x"', '1']) {
      const result = parseClManifest(source);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('invalid');
    }
  });

  test('skema hilang atau bukan bilangan bulat = invalid', () => {
    reject((m) => {
      delete m.schema;
    });
    for (const value of ['2', null, 2.5, true]) {
      reject((m) => {
        m.schema = value;
      });
    }
    const empty = parseClManifest('{}');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.reason).toBe('invalid');
  });

  test('bilangan bulat selain 2 = unsupported-schema, dicek sebelum bidang lain', () => {
    reject((m) => {
      m.schema = 1;
    }, 'unsupported-schema');
    reject((m) => {
      m.schema = 3;
    }, 'unsupported-schema');
    // bidang lain rusak, skema tetap menentukan alasan
    reject((m) => {
      m.schema = 3;
      m.number = 'x';
      m.files = [];
    }, 'unsupported-schema');
  });

  test('number harus bilangan bulat >= 1', () => {
    for (const value of [0, -1, 1.5, '1', null, Number.NaN, 1e21, 2 ** 53 + 2]) {
      reject((m) => {
        m.number = value;
      });
    }
  });

  test('minApp harus teks', () => {
    reject((m) => {
      m.minApp = 3;
    });
    reject((m) => {
      delete m.minApp;
    });
  });

  test('computerHash dan routerHash harus 64 hex huruf kecil', () => {
    for (const key of ['computerHash', 'routerHash']) {
      for (const value of ['', 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64), 5]) {
        reject((m) => {
          m[key] = value;
        });
      }
    }
  });

  test('files tidak boleh kosong, bukan daftar, atau melebihi CL_FILES_MAX', () => {
    reject((m) => {
      m.files = [];
    });
    reject((m) => {
      m.files = 'x';
    });
    reject((m) => {
      const files = (m.files as Mutable[]).slice(0, 1);
      for (let i = 0; i < CL_FILES_MAX; i++) {
        files.push({ path: `s/f${i}.rsc`, role: 'script', sha256: HASH_A, size: 1 });
      }
      m.files = files;
    });
  });

  test('path harus lolos validateClPath', () => {
    for (const path of ['', '/abs', 'a\\b', '../x', 'CON.rsc', 'a:b', 'x/', 'a'.repeat(201)]) {
      reject((m) => {
        (m.files as Mutable[])[1] = { path, role: 'script', sha256: HASH_A, size: 1 };
      });
    }
  });

  test('dua jalur dengan pathKey sama ditolak', () => {
    reject((m) => {
      (m.files as Mutable[]).push({
        path: 'SCRIPTS/Mikrotik/V7.rsc',
        role: 'script',
        sha256: HASH_B,
        size: 1,
      });
    });
    reject((m) => {
      (m.files as Mutable[]).push({
        path: 'scripts/mikrotik/v7.rsc',
        role: 'script',
        sha256: HASH_B,
        size: 1,
      });
    });
  });

  test('peran di luar settings|script|router ditolak', () => {
    reject((m) => {
      (m.files as Mutable[])[1] = {
        path: 'x.rsc',
        role: 'firmware',
        sha256: HASH_A,
        size: 1,
      };
    });
  });

  test('sha256 harus 64 hex huruf kecil', () => {
    for (const value of ['', 'a'.repeat(63), 'A'.repeat(64), 'z'.repeat(64), null]) {
      reject((m) => {
        (m.files as Mutable[])[1] = {
          path: 'scripts/mikrotik/v7.rsc',
          role: 'script',
          sha256: value,
          size: 1,
        };
      });
    }
  });

  test('size harus bilangan bulat tak negatif dan di bawah batas peran', () => {
    for (const size of [-1, 1.5, '3', null]) {
      reject((m) => {
        (m.files as Mutable[])[1] = {
          path: 'scripts/mikrotik/v7.rsc',
          role: 'script',
          sha256: HASH_A,
          size,
        };
      });
    }
    reject((m) => {
      (m.files as Mutable[])[1] = {
        path: 'scripts/mikrotik/v7.rsc',
        role: 'script',
        sha256: HASH_A,
        size: CL_TEXT_MAX_BYTES + 1,
      };
    });
    reject((m) => {
      (m.files as Mutable[])[0] = {
        path: 'settings.json',
        role: 'settings',
        sha256: HASH_A,
        size: CL_TEXT_MAX_BYTES + 1,
      };
    });
    reject((m) => {
      (m.files as Mutable[])[2] = {
        path: 'router/fw.npk',
        role: 'router',
        sha256: HASH_A,
        size: CL_BINARY_MAX_BYTES + 1,
      };
    });
    // tepat di batas diterima
    const ok = JSON.parse(JSON.stringify(full())) as ClManifest;
    ok.files[1] = { ...ok.files[1], size: CL_TEXT_MAX_BYTES } as ClManifest['files'][number];
    ok.files[2] = { ...ok.files[2], size: CL_BINARY_MAX_BYTES } as ClManifest['files'][number];
    expect(parseClManifest(JSON.stringify(ok)).ok).toBe(true);
  });

  test('settings.json harus tepat satu dan berperan settings', () => {
    reject((m) => {
      m.files = (m.files as Mutable[]).slice(1);
    });
    reject((m) => {
      (m.files as Mutable[]).push({
        path: 'settings.json',
        role: 'settings',
        sha256: HASH_A,
        size: 1,
      });
    });
    reject((m) => {
      (m.files as Mutable[])[0] = {
        path: 'settings.json',
        role: 'script',
        sha256: HASH_C,
        size: 120,
      };
    });
    // peran settings pada jalur lain
    reject((m) => {
      (m.files as Mutable[])[1] = {
        path: 'other.json',
        role: 'settings',
        sha256: HASH_A,
        size: 1,
      };
    });
  });

  test('scriptPath non-null harus ada di files berperan script', () => {
    reject((m) => {
      (m.firmwares as Mutable[])[0] = {
        brandId: 'brand-1',
        code: 'v7',
        label: 'x',
        scriptPath: 'scripts/tidak-ada.rsc',
      };
    });
    // ada di files tetapi berperan router
    reject((m) => {
      (m.firmwares as Mutable[])[0] = {
        brandId: 'brand-1',
        code: 'v7',
        label: 'x',
        scriptPath: 'router/fw.npk',
      };
    });
  });

  test('kode firmware ganda dalam satu Merk ditolak, di Merk lain boleh', () => {
    reject((m) => {
      (m.firmwares as Mutable[]).push({
        brandId: 'brand-1',
        code: 'v7',
        label: 'dobel',
        scriptPath: null,
      });
    });
    expect(parseClManifest(JSON.stringify(full())).ok).toBe(true); // brand-2 / v7 sudah ada di full()
  });

  test('brandId firmware tidak boleh kosong atau lebih dari BRAND_ID_MAX', () => {
    reject((m) => {
      (m.firmwares as Mutable[])[1] = { brandId: '', code: 'v6', label: 'x', scriptPath: null };
    });
    reject((m) => {
      (m.firmwares as Mutable[])[1] = {
        brandId: 'b'.repeat(BRAND_ID_MAX + 1),
        code: 'v6',
        label: 'x',
        scriptPath: null,
      };
    });
    const ok = JSON.parse(JSON.stringify(full())) as ClManifest;
    ok.firmwares[1] = {
      brandId: 'b'.repeat(BRAND_ID_MAX),
      code: 'v6',
      label: 'x',
      scriptPath: null,
    };
    expect(parseClManifest(JSON.stringify(ok)).ok).toBe(true);
  });

  test('bentuk firmware yang salah ditolak', () => {
    reject((m) => {
      m.firmwares = 'x';
    });
    reject((m) => {
      (m.firmwares as Mutable[])[1] = { brandId: 'b', code: '', label: 'x', scriptPath: null };
    });
    reject((m) => {
      (m.firmwares as Mutable[])[1] = { brandId: 'b', code: 'v6', label: 3, scriptPath: null };
    });
    reject((m) => {
      (m.firmwares as Mutable[])[1] = { brandId: 'b', code: 'v6', label: 'x', scriptPath: 5 };
    });
  });

  test('pesan galat tidak mengutip isi bidang', () => {
    const m = JSON.parse(JSON.stringify(full())) as Mutable;
    m.computerHash = 'RAHASIA-SENTINEL';
    const result = parseClManifest(JSON.stringify(m));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).not.toContain('RAHASIA-SENTINEL');
  });
});

describe('manifestNeedsNewerApp', () => {
  test('membandingkan versi', () => {
    expect(manifestNeedsNewerApp('0.0.0', '0.1.0')).toBe(false);
    // Beta 1.2.0 memenuhi minimum 1.2.0.
    expect(manifestNeedsNewerApp('1.2.0', '1.2.0-261229-01')).toBe(false);
    expect(manifestNeedsNewerApp('0.1.0', '0.1.0')).toBe(false);
    expect(manifestNeedsNewerApp('1.2.0', '1.1.9')).toBe(true);
  });

  test('minApp tak sah dianggap butuh aplikasi lebih baru', () => {
    expect(manifestNeedsNewerApp('x', '1.0.0')).toBe(true);
    expect(manifestNeedsNewerApp('', '1.0.0')).toBe(true);
    expect(manifestNeedsNewerApp('1.0', '1.0.0')).toBe(true);
  });
});
