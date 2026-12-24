import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'vitest';
import { MODULE_LINKS } from '@/app/module-links';
import { expectNoViolations, findLines } from '../../../../../scripts/guard-hints';
import { GUIDE_CATALOG } from './index';

const SELF = 'web/src/modules/guide/catalog/module-coverage.test.ts';
const LINKS = 'web/src/app/module-links.ts';

/**
 * Modul di `MODULE_LINKS` yang BELUM punya panduan `dasar` (spek 4.7 meminta tiap modul berhalaman punya, tetapi
 * spek 7 hanya mencakup layout, PWA, push, dan Serah Terima pada tahap awal). Daftar ini sengaja eksplisit: modul
 * baru di `MODULE_LINKS` tanpa panduan dan tanpa dicantumkan di sini menggagalkan tes. Hapus entri begitu
 * panduannya ada.
 */
const MODULES_WITHOUT_GUIDE_YET: readonly string[] = [
  // Tahap berikutnya (spek 7 butir 4).
  'access',
  'item',
  'sticker',
  'stickerstock',
  // `serial` sudah punya panduan dasar (2026-11-17); tim servis (`serialservice`) belum dicakup.
  'serialservice',
  // Keluar Gudang (serialwh): panduan menyusul setelah fitur diuji di perangkat.
  'serialwh',
  // Barang Masuk (arrival): panduan interaktif belum dicakup.
  'arrival',
  // Dashboard: panduan interaktif di luar cakupan v1.
  'dashboard',
];

function modulesWithDasar(): Set<string> {
  const modules = new Set<string>();
  for (const entry of GUIDE_CATALOG) {
    if (entry.kind !== 'dasar' || entry.izin === undefined) continue;
    const alternatives = Array.isArray(entry.izin) ? entry.izin : [entry.izin];
    for (const permission of alternatives) modules.add(permission.module);
  }
  return modules;
}

/** `berkas:baris` kemunculan pertama `pattern` pada berkas di folder `web/src` (baris 1 bila tidak ada). */
function at(file: string, pattern: RegExp): string {
  const source = readFileSync(path.resolve(__dirname, '../../../../..', file), 'utf8');
  return `${file}:${findLines(source, pattern)[0]?.line ?? 1}`;
}

describe('cakupan panduan dasar per modul', () => {
  const linked = Object.keys(MODULE_LINKS);
  const listAt = () => at(SELF, /^const MODULES_WITHOUT_GUIDE_YET/m);

  test('setiap modul di MODULE_LINKS punya panduan dasar atau tercantum di daftar "belum"', () => {
    const covered = modulesWithDasar();
    const missing = linked.filter(
      (module) => !covered.has(module) && !MODULES_WITHOUT_GUIDE_YET.includes(module),
    );
    expectNoViolations(
      missing.map(
        (module) =>
          `${at(LINKS, new RegExp(`^\\s*${module}:`, 'm'))}  modul '${module}' belum punya panduan dasar dan belum dicantumkan`,
      ),
      {
        summary: 'Modul di MODULE_LINKS tanpa panduan dasar',
        fix: [
          "pilih salah satu: (a) buat panduan dasar: entri kind: 'dasar' dengan izin { module: '<kunci>', level: 'view' } di web/src/modules/guide/catalog/<modul>.ts, beserta id dan versinya di shared/guides.ts (GUIDE_IDS dan GUIDE_VERSIONS) dalam perubahan yang sama (aturan \"Checklist rilis panduan interaktif\" di CLAUDE.md); atau",
          `(b) tunda panduannya: catat modulnya di MODULES_WITHOUT_GUIDE_YET (${SELF}) beserta komentar alasannya`,
        ],
        id: 'module-guide-coverage',
      },
    );
  });

  test('daftar "belum" tidak basi: hanya modul nyata yang belum punya panduan', () => {
    const covered = modulesWithDasar();
    const stale = MODULES_WITHOUT_GUIDE_YET.filter(
      (module) => !linked.includes(module) || covered.has(module),
    );
    expectNoViolations(
      stale.map((module) =>
        linked.includes(module)
          ? `${listAt()}  '${module}' sudah punya panduan dasar`
          : `${listAt()}  '${module}' bukan modul di MODULE_LINKS (modul dihapus atau salah ketik)`,
      ),
      {
        summary: 'Entri MODULES_WITHOUT_GUIDE_YET sudah tidak berlaku',
        fix: `hapus entri itu (dan komentarnya) dari MODULES_WITHOUT_GUIDE_YET di ${SELF}`,
        id: 'module-guide-coverage',
      },
    );
  });
});
