// Tes pustaka CLI: argumen, nama, templat, rencana berkas, keluaran, dan pembantu DB (tanpa basis data).
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DbError } from '../../server/src/core/db';
import { removeTempDirSync } from '../../server/test-support/safe-rm';
import { DRY_RUN_OPTION, parseArgs } from './lib/args';
import { classifyDbError, dbUrlOf, targetFromUrl } from './lib/db';
import { createPlan, realFs, resolveInside, toLf } from './lib/files';
import { formatHelp } from './lib/help';
import { defaultPort, parsePort } from './lib/local-db';
import { parseName, splitWords, toName } from './lib/names';
import { createOutput, memoryOutput, useColor } from './lib/output';
import { RenderError, render, templateVariables } from './lib/render';
import { at, memoryFs, TEST_ROOT } from './lib/testing';
import { CliError, type OptionSpec, UsageError } from './lib/types';

const SPECS: OptionSpec[] = [
  { name: 'force', type: 'boolean', description: 'x' },
  { name: 'port', type: 'string', description: 'x' },
  { name: 'message', short: 'm', type: 'string[]', description: 'x' },
  DRY_RUN_OPTION,
];

describe('parseArgs', () => {
  test('posisional, opsi boolean, string, dan berulang', () => {
    const args = parseArgs(
      ['server', '--force', '--port', '3310', '-m', 'a', '--message=b', '-m=c', 'sisa'],
      SPECS,
    );
    expect(args.positionals).toEqual(['server', 'sisa']);
    expect(args.flag('force')).toBe(true);
    expect(args.flag('dry-run')).toBe(false);
    expect(args.string('port')).toBe('3310');
    expect(args.string('port')).toBe('3310');
    expect(args.list('message')).toEqual(['a', 'b', 'c']);
  });

  test('--nama=nilai untuk string; string terakhir menang', () => {
    const args = parseArgs(['--port=1', '--port=2'], SPECS);
    expect(args.string('port')).toBe('2');
  });

  test('"--" mengakhiri opsi dan "-" adalah posisional', () => {
    const args = parseArgs(['--', '--force', '-'], SPECS);
    expect(args.positionals).toEqual(['--force', '-']);
    expect(args.flag('force')).toBe(false);
    expect(parseArgs(['-'], SPECS).positionals).toEqual(['-']);
  });

  test('opsi tidak dikenal ditolak (salah ketik tidak diabaikan)', () => {
    expect(() => parseArgs(['--forse'], SPECS)).toThrow(UsageError);
    expect(() => parseArgs(['-x'], SPECS)).toThrow('Opsi tidak dikenal: -x');
  });

  test('opsi string tanpa nilai, atau nilainya opsi lain, ditolak', () => {
    expect(() => parseArgs(['--port'], SPECS)).toThrow('membutuhkan nilai');
    expect(() => parseArgs(['--port', '--force'], SPECS)).toThrow('membutuhkan nilai');
    expect(() => parseArgs(['-m'], SPECS)).toThrow('membutuhkan nilai');
    // nilai yang diawali "-" tetapi bukan opsi dikenal tetap boleh
    expect(parseArgs(['-m', '-bukan-opsi'], SPECS).list('message')).toEqual(['-bukan-opsi']);
  });

  test('opsi boolean tidak menerima nilai', () => {
    expect(() => parseArgs(['--force=ya'], SPECS)).toThrow('tidak menerima nilai');
  });

  test('mengakses opsi yang tidak dideklarasikan atau salah tipe = galat programmer', () => {
    const args = parseArgs([], SPECS);
    expect(() => args.flag('tidak-ada')).toThrow('tidak dideklarasikan');
    expect(() => args.string('force')).toThrow('bukan string tunggal');
    expect(() => args.flag('port')).toThrow('bukan boolean');
    expect(() => args.list('port')).toThrow('bukan string berulang');
  });
});

describe('names', () => {
  test('splitWords: kebab, snake, camel, Pascal, singkatan, dan angka', () => {
    expect(splitWords('tambah-kolom')).toEqual(['tambah', 'kolom']);
    expect(splitWords('tambah_kolom')).toEqual(['tambah', 'kolom']);
    expect(splitWords('tambahKolom')).toEqual(['tambah', 'kolom']);
    expect(splitWords('TambahKolom')).toEqual(['tambah', 'kolom']);
    expect(splitWords('qrCode')).toEqual(['qr', 'code']);
    expect(splitWords('HTMLParser')).toEqual(['html', 'parser']);
    expect(splitWords('tambah2')).toEqual(['tambah2']);
    expect(splitWords('v2Api')).toEqual(['v2', 'api']);
  });

  test('parseName: semua gaya', () => {
    const name = parseName('tambahKolom-catatan', 'nama');
    expect(name).toEqual({
      words: ['tambah', 'kolom', 'catatan'],
      kebab: 'tambah-kolom-catatan',
      snake: 'tambah_kolom_catatan',
      camel: 'tambahKolomCatatan',
      pascal: 'TambahKolomCatatan',
    });
    expect(toName(['a']).pascal).toBe('A');
  });

  test('parseName menolak jalur berbahaya, spasi, dan karakter di luar huruf/angka/-/_', () => {
    for (const bad of [
      '..',
      '../x',
      'a/b',
      'a\\b',
      'a b',
      'a.b',
      '-a',
      '_a',
      'a-',
      'a--b',
      'a__b',
      '1a',
      'a;b',
      'a\0b',
      'é',
      ' a',
      'a\n',
      '',
    ]) {
      expect(() => parseName(bad, 'nama'), JSON.stringify(bad)).toThrow(UsageError);
    }
    expect(() => parseName(undefined, 'nama')).toThrow('wajib diisi');
    expect(() => parseName('a'.repeat(65), 'nama')).toThrow('terlalu panjang');
    expect(parseName('a'.repeat(64), 'nama').kebab).toHaveLength(64);
  });

  test('parseName menolak nama cadangan Windows', () => {
    for (const reserved of ['con', 'CON', 'nul', 'Aux', 'com1', 'lpt9', 'node_modules']) {
      expect(() => parseName(reserved, 'nama'), reserved).toThrow('nama cadangan');
    }
    expect(parseName('console', 'nama').kebab).toBe('console');
  });
});

describe('render', () => {
  test('mengganti variabel, spasi di dalam kurung boleh', () => {
    expect(render('a {{x}} b {{ y }}', { x: '1', y: '2' })).toBe('a 1 b 2');
  });

  test('variabel yang tidak diberikan = galat', () => {
    expect(() => render('{{ada}} {{hilang}}', { ada: '1' })).toThrow(RenderError);
    expect(() => render('{{hilang}}', {})).toThrow('"hilang"');
  });

  test('bukan identifier (JSX style) dibiarkan; \\{{x}} menjadi {{x}} harfiah', () => {
    expect(render('style={{ width: 1 }}', {})).toBe('style={{ width: 1 }}');
    expect(render('\\{{x}} dan {{x}}', { x: 'ok' })).toBe('{{x}} dan ok');
  });

  test('nilai yang berisi {{ tidak dirender ulang', () => {
    expect(render('{{a}}', { a: '{{b}}' })).toBe('{{b}}');
  });

  test('templateVariables', () => {
    expect(templateVariables('{{b}} {{a}} \\{{c}} {{a}}')).toEqual(['a', 'b']);
  });
});

describe('resolveInside', () => {
  test('menerima jalur relatif di dalam akar; menolak keluar, absolut, kosong, NUL', () => {
    expect(resolveInside(TEST_ROOT, 'a/b.txt')).toBe(join(TEST_ROOT, 'a', 'b.txt'));
    for (const bad of ['', '../x', 'a/../../x', '/etc/passwd', 'a\0b', '.', 'a/..']) {
      expect(() => resolveInside(TEST_ROOT, bad), bad).toThrow(CliError);
    }
  });
});

describe('Plan', () => {
  const plan = (fs = memoryFs(), dryRun = false) => ({
    fs,
    plan: createPlan(fs, TEST_ROOT, dryRun),
  });

  test('create menulis berkas baru dengan LF dan membuat foldernya', () => {
    const { fs, plan: p } = plan();
    const result = p.create('a/b/c.txt', 'x\r\ny\r\n').apply();
    expect(result.created).toEqual(['a/b/c.txt']);
    expect(fs.files.get(at('a/b/c.txt'))).toBe('x\ny\n');
  });

  test('create MENOLAK menimpa dan tidak menulis apa pun (semua-atau-tidak-sama-sekali)', () => {
    const { fs, plan: p } = plan(memoryFs({ [at('ada.txt')]: 'lama' }));
    p.create('baru.txt', 'x').create('ada.txt', 'x');
    expect(() => p.apply()).toThrow('sudah ada');
    expect(fs.files.get(at('ada.txt'))).toBe('lama');
    expect(fs.files.has(at('baru.txt'))).toBe(false);
  });

  test('menulis dua kali ke jalur yang sama = galat', () => {
    const { plan: p } = plan();
    p.create('x.txt', '1').create('x.txt', '2');
    expect(() => p.apply()).toThrow('dua kali');
  });

  test('jalur keluar dari akar ditolak', () => {
    const { plan: p } = plan();
    p.create('../luar.txt', 'x');
    expect(() => p.apply()).toThrow('keluar dari folder proyek');
  });

  test('dry-run melaporkan tanpa menulis', () => {
    const { fs, plan: p } = plan(memoryFs(), true);
    const result = p.create('a.txt', 'x').apply();
    expect(result.dryRun).toBe(true);
    expect(result.created).toEqual(['a.txt']);
    expect(fs.writes).toEqual([]);
  });

  test('overwrite membuat cadangan .bak, dan tidak menimpa cadangan lama', () => {
    const fs = memoryFs({ [at('e.txt')]: 'lama', [at('e.txt.bak')]: 'cadangan-lama' });
    const result = createPlan(fs, TEST_ROOT, false)
      .overwrite('e.txt', 'baru', { backup: true })
      .apply();
    expect(result.overwritten).toEqual(['e.txt']);
    expect(fs.files.get(at('e.txt'))).toBe('baru');
    expect(fs.files.get(at('e.txt.bak'))).toBe('cadangan-lama');
    expect(fs.files.get(at('e.txt.bak1'))).toBe('lama');
  });

  describe('insert', () => {
    const base = 'a\nb\nANCHOR\nc\n';
    const insert = (
      position: 'before' | 'after',
      content = base,
      anchor: string | RegExp = 'ANCHOR',
    ) => {
      const fs = memoryFs({ [at('f.txt')]: content });
      const result = createPlan(fs, TEST_ROOT, false)
        .insert('f.txt', { anchor, position, snippet: '  baru', manual: 'tambah manual' })
        .apply();
      return { fs, result };
    };

    test('sebelum dan sesudah baris titik sambung', () => {
      expect(insert('before').fs.files.get(at('f.txt'))).toBe('a\nb\n  baru\nANCHOR\nc\n');
      const after = insert('after');
      expect(after.fs.files.get(at('f.txt'))).toBe('a\nb\nANCHOR\n  baru\nc\n');
      expect(after.result.inserted).toEqual(['f.txt']);
    });

    test('titik sambung di baris pertama dan di baris terakhir tanpa newline', () => {
      expect(insert('before', 'ANCHOR\nz\n').fs.files.get(at('f.txt'))).toBe('  baru\nANCHOR\nz\n');
      expect(insert('after', 'a\nANCHOR').fs.files.get(at('f.txt'))).toBe('a\nANCHOR\n  baru\n');
    });

    test('RegExp sebagai titik sambung', () => {
      expect(insert('after', base, /^ANCH.R$/m).fs.files.get(at('f.txt'))).toBe(
        'a\nb\nANCHOR\n  baru\nc\n',
      );
    });

    test('idempoten: isi yang sudah ada tidak disisipkan lagi', () => {
      const once = insert('after');
      const again = createPlan(once.fs, TEST_ROOT, false)
        .insert('f.txt', { anchor: 'ANCHOR', position: 'after', snippet: '  baru', manual: 'm' })
        .apply();
      expect(again.already).toEqual(['f.txt']);
      expect(again.inserted).toEqual([]);
      expect(once.fs.files.get(at('f.txt'))).toBe('a\nb\nANCHOR\n  baru\nc\n');
    });

    test('titik sambung tidak ada, ganda, atau berkas hilang = langkah manual, bukan galat', () => {
      const none = insert('after', 'a\nb\n');
      expect(none.result.manual[0]).toContain('titik sambung tidak ditemukan');
      expect(none.result.manual[0]).toContain('tambah manual');
      expect(none.fs.files.get(at('f.txt'))).toBe('a\nb\n');
      const twice = insert('after', 'ANCHOR\nANCHOR\n');
      expect(twice.result.manual[0]).toContain('titik sambung ganda');
      const missing = createPlan(memoryFs(), TEST_ROOT, false)
        .insert('tidak-ada.txt', {
          anchor: 'x',
          position: 'after',
          snippet: 's',
          manual: 'lakukan X',
        })
        .apply();
      expect(missing.manual[0]).toContain('tidak-ada.txt tidak ditemukan');
    });

    test('mempertahankan akhir baris CRLF milik berkas tujuan', () => {
      const { fs } = insert('after', 'a\r\nANCHOR\r\nc\r\n');
      expect(fs.files.get(at('f.txt'))).toBe('a\r\nANCHOR\r\n  baru\r\nc\r\n');
    });

    test('dry-run tidak menulis tetapi melaporkan penyisipan', () => {
      const fs = memoryFs({ [at('f.txt')]: base });
      const result = createPlan(fs, TEST_ROOT, true)
        .insert('f.txt', { anchor: 'ANCHOR', position: 'after', snippet: 's', manual: 'm' })
        .apply();
      expect(result.inserted).toEqual(['f.txt']);
      expect(fs.writes).toEqual([]);
    });
  });

  test('note menjadi langkah manual', () => {
    expect(plan().plan.note('lakukan Y').apply().manual).toEqual(['lakukan Y']);
  });
});

describe('realFs', () => {
  test('menulis, membaca, dan mendaftar folder di folder sementara; folder hilang = []', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qc-cli-fs-'));
    try {
      const fs = realFs();
      const plan = createPlan(fs, dir, false);
      plan.create('x/y.txt', 'halo\r\n').apply();
      expect(readFileSync(join(dir, 'x', 'y.txt'), 'utf8')).toBe('halo\n');
      mkdirSync(join(dir, 'kosong'));
      writeFileSync(join(dir, 'f.txt'), '');
      expect(
        fs
          .readDir(dir)
          .map((entry) => `${entry.name}${entry.isDir ? '/' : ''}`)
          .sort(),
      ).toEqual(['f.txt', 'kosong/', 'x/']);
      expect(fs.readDir(join(dir, 'tidak-ada'))).toEqual([]);
      expect(fs.exists(join(dir, 'x', 'y.txt'))).toBe(true);
    } finally {
      removeTempDirSync(dir);
    }
  });
});

describe('toLf', () => {
  test('CRLF menjadi LF', () => expect(toLf('a\r\nb\r\n')).toBe('a\nb\n'));
});

describe('output', () => {
  test('tanpa warna: teks polos; stderr terpisah', () => {
    const memory = memoryOutput();
    memory.out.heading('Judul');
    memory.out.success('beres');
    memory.out.warn('hati-hati');
    memory.out.error('rusak');
    memory.out.line('x');
    expect(memory.stdout()).toBe('Judul\nOK beres\nPERINGATAN hati-hati\nx\n');
    expect(memory.stderr()).toBe('GALAT rusak\n');
  });

  test('berwarna hanya bila diminta', () => {
    let text = '';
    const out = createOutput(
      {
        stdout: (t) => {
          text += t;
        },
        stderr: () => {},
      },
      true,
    );
    out.success('ok');
    expect(text).toContain('\u001b[32mOK\u001b[0m');
  });

  test('useColor: butuh TTY dan NO_COLOR tidak diset', () => {
    expect(useColor(true, {})).toBe(true);
    expect(useColor(false, {})).toBe(false);
    expect(useColor(true, { NO_COLOR: '1' })).toBe(false);
    expect(useColor(true, { NO_COLOR: '' })).toBe(true);
  });
});

describe('formatHelp', () => {
  test('memuat pemakaian, opsi (tanpa yang tersembunyi), dan contoh', () => {
    const lines = formatHelp({
      name: 'x',
      summary: 'Ringkasan.',
      usage: 'bun run qc x [opsi]',
      options: [
        { name: 'message', short: 'm', type: 'string[]', valueName: 'teks', description: 'pesan' },
        { name: 'rahasia', type: 'string', description: 'x', hidden: true },
        DRY_RUN_OPTION,
      ],
      examples: ['bun run qc x -m a'],
      run: () => 0,
    });
    const text = lines.join('\n');
    expect(text).toContain('bun run qc x [opsi]');
    expect(text).toContain('-m, --message <teks>');
    expect(text).toContain('--dry-run');
    expect(text).not.toContain('rahasia');
    expect(text).toContain('Contoh:');
  });
});

describe('local-db', () => {
  test('parsePort dan defaultPort: --port > QC_LOCAL_DB_PORT (hanya Docker) > bawaan', () => {
    expect(parsePort('3307')).toBe(3307);
    for (const bad of [undefined, '', 'abc', '0', '65536', '33x', '-1']) {
      expect(parsePort(bad), String(bad)).toBeUndefined();
    }
    expect(defaultPort('docker', {})).toBe(3307);
    expect(defaultPort('docker', { env: '3310' })).toBe(3310);
    expect(defaultPort('docker', { env: 'bukan-angka' })).toBe(3307);
    expect(defaultPort('docker', { flag: 4000, env: '3310' })).toBe(4000);
    expect(defaultPort('native', { env: '3310' })).toBe(3306);
    expect(defaultPort('tunnel', {})).toBe(33063);
    expect(defaultPort('native', { flag: 3399 })).toBe(3399);
  });
});

describe('pembantu DB', () => {
  test('targetFromUrl: decode, IPv6, tanpa skema, port bawaan', () => {
    expect(targetFromUrl('mysql://us%20er:p%40ss%3A@127.0.0.1:3307/qc_dev')).toEqual({
      host: '127.0.0.1',
      port: 3307,
      username: 'us er',
      password: 'p@ss:',
      database: 'qc_dev',
    });
    expect(targetFromUrl('mysql://u:p@[::1]:3306/')).toEqual({
      host: '::1',
      port: 3306,
      username: 'u',
      password: 'p',
    });
    expect(targetFromUrl('mysql://u:p@db.lokal/x').port).toBe(3306);
  });

  test('dbUrlOf menyusun URL yang dapat dibaca lagi', () => {
    const target = { host: '127.0.0.1', port: 3307, username: 'u', password: 'p#q', database: 'd' };
    expect(targetFromUrl(dbUrlOf(target))).toEqual(target);
    expect(dbUrlOf({ host: 'h', port: 1, username: 'u', password: '' })).toBe('mysql://u@h:1/');
  });

  test('classifyDbError membedakan sebab dan tidak membocorkan kata sandi', () => {
    const kinds = (errno: number, kind: 'other' | 'unavailable' = 'other') =>
      classifyDbError(new DbError('Access denied for user (using password: YES)', { errno, kind }))
        .kind;
    expect(kinds(0, 'unavailable')).toBe('unreachable');
    expect(kinds(1045)).toBe('auth');
    expect(kinds(1049)).toBe('unknown-db');
    expect(kinds(1044)).toBe('denied');
    expect(kinds(1064)).toBe('other');
    expect(classifyDbError(new Error('tidak menjawab dalam 5000 ms')).kind).toBe('timeout');
    expect(classifyDbError(new Error('rahasia-sandi')).message).not.toContain('rahasia-sandi');
  });
});
