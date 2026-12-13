// Penjaga sumber (I-8, review akhir putaran "rotasi interface Mode Tunggal"): CLAUDE.md dan ledger menyatakan
// "Mode Multi tidak pernah menyentuh routerRotation (struktur kode, bukan hanya konvensi)" -- G6 (rotasi
// otomatis pasca-inject sukses) hidup SELURUHNYA di dalam `runInject` (`use-country-lock.ts`), dan mesin
// inject Mode Multi (`use-multi.ts` dkk) punya jalur sendiri yang tak pernah memanggil `runInject` atau
// `routerRotation`. Sebelumnya klaim ini hanya dibuktikan lewat grep manual sekali saat review; tes ini
// menjaganya tetap benar ke depan -- siapa pun yang menambah panggilan `routerRotation`/`switchTo` ke jalur
// Multi akan membuat tes ini gagal, bukan baru ketahuan saat review berikutnya.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const DIR = dirname(fileURLToPath(import.meta.url));

/** Semua berkas PRODUKSI (bukan tes) yang namanya menyebut Multi -- jalur inject Mode Multi. */
const MULTI_FILES = [
  join(DIR, 'use-multi.ts'),
  join(DIR, 'use-multi-brand.ts'),
  join(DIR, 'lib/multi-prefs.ts'),
  join(DIR, 'components/multi-panel.tsx'),
  join(DIR, 'components/multi-form.tsx'),
  join(DIR, 'components/multi-device-table.tsx'),
  join(DIR, 'components/workbench/multi-device-table.tsx'),
];

const FORBIDDEN = ['routerRotation', 'runInject'];

describe('Mode Multi tidak pernah menyentuh routerRotation (G6 no-op, I-8 review akhir)', () => {
  for (const file of MULTI_FILES) {
    test(`${file.slice(DIR.length + 1)} tidak menyebut routerRotation/runInject`, () => {
      const source = readFileSync(file, 'utf8');
      for (const term of FORBIDDEN) {
        expect(source).not.toContain(term);
      }
    });
  }
});
