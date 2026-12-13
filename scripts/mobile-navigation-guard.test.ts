import { test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expectNoViolations, lineOf } from './guard-hints';
import { stripComments } from './strip-comments';

// Aturan project (CLAUDE.md, "Navigasi ponsel"; spek redesain butir 41): riwayat peramban adalah tumpukan layar.
// (1) overlay modal (dialog, alert dialog, sheet, lembar pilihan, mode pilih) menyisipkan satu entri riwayat lewat
// `useBackToClose`; (2) filter/cari/urut/tab memakai `replace`, bukan push; (3) form tulis (rute `new`/`edit`)
// bernavigasi lewat `useStackNavigation` (push/replace/pop), bukan `navigate` mentah.

const ROOT = join(import.meta.dir, '..');
const WEB = join(ROOT, 'web/src');

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, found);
    else if (/\.(ts|tsx)$/.test(path) && !/\.test\.(ts|tsx)$/.test(path)) found.push(path);
  }
  return found;
}

const rel = (file: string) => relative(ROOT, file).replaceAll('\\', '/');

/** Pemanggilan dari `needle` (mis. `navigate(`) sampai kurung penutup seimbang: teksnya dan nomor barisnya. */
function callsOf(source: string, needle: string): Array<{ text: string; line: number }> {
  const calls: Array<{ text: string; line: number }> = [];
  let from = 0;
  for (;;) {
    const start = source.indexOf(needle, from);
    if (start === -1) return calls;
    let depth = 0;
    let end = start + needle.length - 1;
    for (let i = end; i < source.length; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')' && --depth === 0) {
        end = i;
        break;
      }
    }
    calls.push({ text: source.slice(start, end + 1), line: lineOf(source, start) });
    from = end + 1;
  }
}

/** Satu-satunya berkas yang boleh memakai primitif overlay modal Radix secara langsung (semuanya memasang back). */
const OVERLAY_KIT = [
  'web/src/components/ui/dialog.tsx',
  'web/src/components/ui/alert-dialog.tsx',
  'web/src/components/ui/sheet.tsx',
];

test('overlay modal hanya lewat kit (Dialog/AlertDialog/Sheet) yang memasang useBackToClose', () => {
  const direct: string[] = [];
  for (const file of walk(WEB)) {
    const source = stripComments(readFileSync(file, 'utf8'));
    const importsPrimitive =
      /from ['"]radix-ui['"]/.test(source) &&
      /\b(Dialog|AlertDialog)\b\s+as\s+\w+|\b(Dialog|AlertDialog)\b[^;]*from ['"]radix-ui['"]/.test(
        source,
      );
    // Memakai bagian lain primitif (mis. `Cancel`) boleh; yang dilarang adalah merakit `Root` sendiri.
    const root = /\.Root\b/.exec(source);
    if (importsPrimitive && root && !OVERLAY_KIT.includes(rel(file))) {
      direct.push(
        `${rel(file)}:${lineOf(source, root.index)}: merakit .Root primitif Radix sendiri`,
      );
    }
  }
  expectNoViolations(direct, {
    summary: 'Overlay modal dirakit langsung dari primitif Radix (tanpa useBackToClose)',
    fix: [
      'pakai kit: Dialog (web/src/components/ui/dialog.tsx), AlertDialog (ui/alert-dialog.tsx), atau Sheet (ui/sheet.tsx); ketiganya sudah memasang useBackToCloseRoot sehingga tombol kembali ponsel menutup overlay',
      'overlay baru yang tidak lewat kit wajib memanggil useBackToClose (web/src/hooks/use-back-to-close.ts)',
    ],
    id: 'mobile-navigation',
  });
  const missing = OVERLAY_KIT.filter(
    (kit) => !readFileSync(join(ROOT, kit), 'utf8').includes('useBackToCloseRoot'),
  ).map((kit) => `${kit}: tidak memanggil useBackToCloseRoot`);
  expectNoViolations(missing, {
    summary: 'Kit overlay tidak lagi memasang useBackToCloseRoot',
    fix: 'pasang kembali useBackToCloseRoot di akar komponen itu (lihat web/src/hooks/use-back-to-close.ts dan akar ui/dialog.tsx sebagai contoh)',
    id: 'mobile-navigation',
  });
});

test('lembar pilihan combobox dan mode pilih memasang useBackToClose', () => {
  const missing = [
    'web/src/components/combobox.tsx',
    'web/src/components/data-table/use-long-press-select.ts',
  ]
    .filter((file) => !readFileSync(join(ROOT, file), 'utf8').includes('useBackToClose('))
    .map((file) => `${file}: tidak memanggil useBackToClose(`);
  expectNoViolations(missing, {
    summary: 'Lembar pilihan combobox atau mode pilih tidak memasang useBackToClose',
    fix: 'panggil useBackToClose(...) (web/src/hooks/use-back-to-close.ts) saat lembar/mode pilih terbuka agar tombol kembali ponsel menutupnya, bukan meninggalkan halaman',
    id: 'mobile-navigation',
  });
});

/** Pengecualian bernama: navigasi `search` tanpa `replace` yang memang sah (kosong: belum ada). */
const SEARCH_PUSH_EXCEPTIONS = new Set<string>([]);

test('navigate yang hanya mengubah search (filter/cari/urut/tab) memakai replace: true', () => {
  const violations: string[] = [];
  for (const file of walk(WEB)) {
    if (rel(file) === 'web/src/hooks/use-stack-navigation.ts') continue;
    const source = stripComments(readFileSync(file, 'utf8'));
    for (const call of callsOf(source, 'navigate(')) {
      const staysOnPage = !/\bto:/.test(call.text) || /to:\s*['"]\.['"]/.test(call.text);
      if (/\bsearch:/.test(call.text) && staysOnPage && !/replace:\s*true/.test(call.text)) {
        if (!SEARCH_PUSH_EXCEPTIONS.has(rel(file)))
          violations.push(`${rel(file)}:${call.line}: ${call.text.slice(0, 80)}`);
      }
    }
  }
  expectNoViolations(violations, {
    summary: 'navigate({ search }) di halaman yang sama tanpa replace: true',
    fix: [
      'filter, cari, urut, dan tab mengganti riwayat, bukan menambah: tulis navigate({ search: ..., replace: true })',
      'push hanya untuk membuka View atau form baru; untuk navigasi berpindah halaman pakai useStackNavigation (web/src/hooks/use-stack-navigation.ts)',
      'pengecualian sah bernama: tambahkan jalur berkas ke SEARCH_PUSH_EXCEPTIONS di scripts/mobile-navigation-guard.test.ts beserta alasannya',
    ],
    id: 'mobile-navigation',
  });
});

test('rute form tulis (new/edit) bernavigasi lewat useStackNavigation, bukan navigate mentah', () => {
  const violations: string[] = [];
  for (const file of walk(join(WEB, 'routes'))) {
    if (!/\/(new|edit)\.tsx$/.test(file.replaceAll('\\', '/'))) continue;
    const source = stripComments(readFileSync(file, 'utf8'));
    const raw = /\bnavigate\(|\buseNavigate\b/.exec(source);
    if (raw) violations.push(`${rel(file)}:${lineOf(source, raw.index)}: ${raw[0]}`);
  }
  expectNoViolations(violations, {
    summary: 'Rute form tulis (new/edit) memakai navigate mentah',
    fix: [
      'pakai useStackNavigation (web/src/hooks/use-stack-navigation.ts): simpan form Tambah = replace ke View record baru atau daftar; simpan form Ubah, Batal = pop',
      'lihat rute new/edit lain (mis. web/src/routes/_app/item/new.tsx) sebagai contoh',
    ],
    id: 'mobile-navigation',
  });
});

test('setiap useBlocker memakai leaveBlocker (pop berdelta 0 dari overlay tak boleh dihalangi; review nav C1)', () => {
  const offenders: string[] = [];
  for (const file of walk(WEB)) {
    const source = stripComments(readFileSync(file, 'utf8'));
    for (const call of callsOf(source, 'useBlocker(')) {
      if (!call.text.includes('leaveBlocker(')) offenders.push(`${rel(file)}:${call.line}`);
    }
  }
  expectNoViolations(offenders, {
    summary: 'useBlocker tanpa leaveBlocker',
    fix: 'tulis useBlocker({ shouldBlockFn: leaveBlocker(...), ... }) dengan leaveBlocker dari web/src/lib/leave-blocker.ts (pop berdelta 0 dari overlay bukan meninggalkan halaman; tanpa itu halaman dimuat ulang)',
    id: 'mobile-navigation',
  });
});
