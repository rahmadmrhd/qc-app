// Tes untuk penulisan berkas generator (lib/files.ts): sisipan berantai ke berkas yang sama, dry-run, titik sambung
// hilang atau ganda, idempoten, dan penolakan menimpa berkas yang sudah ada. Semua lewat sistem berkas di memori.
import { describe, expect, test } from 'bun:test';
import { createPlan, printPlan } from './lib/files';
import { memoryOutput } from './lib/output';
import { at, memoryFs, TEST_ROOT } from './lib/testing';
import { CliError } from './lib/types';

const FILE = 'docs/catatan.txt';
const ABS = at(FILE);

describe('Plan.insert: beberapa sisipan ke berkas yang sama', () => {
  test('dua sisipan berantai: keduanya tertulis, urutannya benar', () => {
    const fs = memoryFs({ [ABS]: 'A\nB\nC\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan
      .insert(FILE, { anchor: 'A', position: 'after', snippet: 'x1', manual: 'manual-1' })
      .insert(FILE, { anchor: 'C', position: 'after', snippet: 'x2', manual: 'manual-2' });
    const result = plan.apply();
    expect(fs.readFile(ABS)).toBe('A\nx1\nB\nC\nx2\n');
    expect(result.inserted).toEqual([FILE, FILE]);
    expect(result.manual).toEqual([]);
  });

  test('tiga sisipan berantai (before, after, before): ketiganya tertulis', () => {
    const fs = memoryFs({ [ABS]: 'satu\ndua\ntiga\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan
      .insert(FILE, { anchor: 'satu', position: 'before', snippet: 'nol', manual: 'm' })
      .insert(FILE, { anchor: 'dua', position: 'after', snippet: 'dua-b', manual: 'm' })
      .insert(FILE, { anchor: 'tiga', position: 'before', snippet: 'tiga-a', manual: 'm' });
    plan.apply();
    expect(fs.readFile(ABS)).toBe('nol\nsatu\ndua\ndua-b\ntiga-a\ntiga\n');
  });

  test('dry-run tidak menulis apa pun, tetapi melaporkan rencananya', () => {
    const fs = memoryFs({ [ABS]: 'A\nB\n' });
    const plan = createPlan(fs, TEST_ROOT, true);
    plan
      .insert(FILE, { anchor: 'A', position: 'after', snippet: 'x1', manual: 'm' })
      .insert(FILE, { anchor: 'B', position: 'after', snippet: 'x2', manual: 'm' })
      .create('baru/berkas.txt', 'isi');
    const result = plan.apply();
    expect(result.dryRun).toBe(true);
    expect(result.inserted).toEqual([FILE, FILE]);
    expect(result.created).toEqual(['baru/berkas.txt']);
    expect(fs.writes).toEqual([]);
    expect(fs.readFile(ABS)).toBe('A\nB\n');
  });

  test('titik sambung hilang: tidak menulis, hasilnya langkah manual', () => {
    const fs = memoryFs({ [ABS]: 'A\nB\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan.insert(FILE, {
      anchor: 'TIDAK_ADA',
      position: 'after',
      snippet: 'x',
      manual: 'pasang manual',
    });
    const result = plan.apply();
    expect(result.inserted).toEqual([]);
    expect(result.manual).toEqual([`${FILE}: titik sambung tidak ditemukan. pasang manual`]);
    expect(fs.writes).toEqual([]);
    expect(fs.readFile(ABS)).toBe('A\nB\n');
  });

  test('titik sambung ganda: tidak menulis, hasilnya langkah manual', () => {
    const fs = memoryFs({ [ABS]: 'A\nA\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan.insert(FILE, { anchor: 'A', position: 'after', snippet: 'x', manual: 'pasang manual' });
    const result = plan.apply();
    expect(result.inserted).toEqual([]);
    expect(result.manual).toEqual([`${FILE}: titik sambung ganda. pasang manual`]);
    expect(fs.writes).toEqual([]);
  });

  test('sisipan yang isinya sudah ada dilewati (idempoten), tanpa menulis', () => {
    const fs = memoryFs({ [ABS]: 'A\nx1\nB\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan.insert(FILE, { anchor: 'A', position: 'after', snippet: 'x1', manual: 'm' });
    const result = plan.apply();
    expect(result.already).toEqual([FILE]);
    expect(fs.writes).toEqual([]);
  });

  test('sisipan kedua yang anchor-nya hilang tidak membatalkan sisipan pertama yang valid', () => {
    const fs = memoryFs({ [ABS]: 'A\nB\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan
      .insert(FILE, { anchor: 'A', position: 'after', snippet: 'x1', manual: 'm' })
      .insert(FILE, { anchor: 'TIDAK_ADA', position: 'after', snippet: 'x2', manual: 'm2' });
    const result = plan.apply();
    expect(result.inserted).toEqual([FILE]);
    expect(result.manual).toHaveLength(1);
    expect(fs.readFile(ABS)).toBe('A\nx1\nB\n');
  });
});

describe('Plan.create: tidak pernah menimpa berkas yang sudah ada', () => {
  test('berkas baru ditulis; berkas yang sudah ada menggagalkan seluruh rencana tanpa menulis apa pun', () => {
    const fs = memoryFs({ [ABS]: 'lama\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan.create('baru.txt', 'isi baru').create(FILE, 'menimpa?');
    expect(() => plan.apply()).toThrow(CliError);
    expect(fs.writes).toEqual([]);
    expect(fs.readFile(ABS)).toBe('lama\n');
    expect(fs.files.has(at('baru.txt'))).toBe(false);
  });

  test('berkas baru saja ditulis dengan LF', () => {
    const fs = memoryFs();
    const result = createPlan(fs, TEST_ROOT, false).create('baru.txt', 'a\r\nb\r\n').apply();
    expect(result.created).toEqual(['baru.txt']);
    expect(fs.readFile(at('baru.txt'))).toBe('a\nb\n');
  });
});

describe('Plan.insert: pemeriksaan "sudah ada" per baris utuh', () => {
  const insert = (content: string, snippet: string) => {
    const fs = memoryFs({ [ABS]: content });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan.insert(FILE, { anchor: 'AWAL', position: 'after', snippet, manual: 'm' });
    return { fs, result: plan.apply() };
  };

  test('cuplikan yang hanya potongan baris lain tetap disisipkan', () => {
    for (const other of [
      "const KEPT = ['x', 'settings',];",
      "  // 'settings',",
      "'settings', 'lain',",
    ]) {
      const { fs, result } = insert(`AWAL\n${other}\n`, "  'settings',");
      expect(result.already, other).toEqual([]);
      expect(fs.readFile(ABS), other).toBe(`AWAL\n  'settings',\n${other}\n`);
    }
  });

  test('baris utuh dengan indentasi berbeda atau banyak baris tetap dianggap sudah ada', () => {
    expect(insert("AWAL\n      'settings',\n", "  'settings',").result.already).toEqual([FILE]);
    expect(insert('AWAL\n{\n  a: 1,\n}\n', '{\n  a: 1,\n}').result.already).toEqual([FILE]);
    expect(insert('AWAL\r\n  x1\r\n', '\r\n  x1\r\n').result.already).toEqual([FILE]);
  });
});

describe('Plan.insert: akhiran baris', () => {
  test('titik sambung berupa teks CRLF cocok pada berkas LF maupun CRLF; akhiran berkas tujuan dipertahankan', () => {
    for (const eol of ['\n', '\r\n']) {
      const fs = memoryFs({ [ABS]: ['A', 'B', 'C', ''].join(eol) });
      const plan = createPlan(fs, TEST_ROOT, false);
      plan.insert(FILE, { anchor: 'A\r\nB', position: 'before', snippet: 'x\r\ny', manual: 'm' });
      expect(plan.apply().manual).toEqual([]);
      expect(fs.readFile(ABS)).toBe(['x', 'y', 'A', 'B', 'C', ''].join(eol));
    }
  });
});

describe('printPlan', () => {
  test('berkas dengan beberapa sisipan hanya satu baris, dengan jumlahnya', () => {
    const fs = memoryFs({ [ABS]: 'A\nB\n', [at('lain.txt')]: 'A\n' });
    const plan = createPlan(fs, TEST_ROOT, false);
    plan
      .insert(FILE, { anchor: 'A', position: 'after', snippet: 'x1', manual: 'm' })
      .insert(FILE, { anchor: 'B', position: 'after', snippet: 'x2', manual: 'm' })
      .insert('lain.txt', { anchor: 'A', position: 'after', snippet: 'x3', manual: 'm' });
    const memory = memoryOutput();
    printPlan(memory.out, plan.apply());
    const lines = memory
      .stdout()
      .split('\n')
      .filter((line) => line.includes('disisipi'));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(`disisipi: ${FILE} (2 sisipan)`);
    expect(lines[1]).toContain('disisipi: lain.txt');
    expect(lines[1]).not.toContain('sisipan)');
  });
});

describe('Plan.apply: tulisan gagal di tengah', () => {
  const OTHER = 'docs/lain.txt';

  /** Sistem berkas memori yang menolak menulis `broken` (EBUSY, seperti berkas dikunci editor di Windows). */
  function lockedFs(
    files: Record<string, string>,
    broken: string,
    options: { partial?: string } = {},
  ) {
    const fs = memoryFs(files);
    const write = fs.writeFile;
    let failures = 0;
    fs.writeFile = (path, content) => {
      if (path.replaceAll('\\', '/').endsWith(broken) && failures === 0) {
        failures += 1;
        if (options.partial !== undefined) write(path, options.partial);
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      write(path, content);
    };
    return fs;
  }

  const run = (fs: ReturnType<typeof memoryFs>) => {
    const plan = createPlan(fs, TEST_ROOT, false);
    plan
      .create('baru/satu.txt', 'satu\n')
      .insert(FILE, { anchor: 'A', position: 'after', snippet: 'x1', manual: 'm' })
      .insert(FILE, { anchor: 'B', position: 'after', snippet: 'x2', manual: 'm' })
      .insert(OTHER, { anchor: 'C', position: 'after', snippet: 'y', manual: 'm' })
      .create('baru/dua.txt', 'dua\n');
    try {
      plan.apply();
    } catch (error) {
      return error as CliError;
    }
    throw new Error('seharusnya gagal');
  };

  test('galat dijelaskan: yang sudah dibuat, yang dipulihkan, dan yang belum ditulis', () => {
    const fs = lockedFs({ [ABS]: 'A\r\nB\r\n', [at(OTHER)]: 'C\n' }, OTHER);
    const error = run(fs);
    expect(error).toBeInstanceOf(CliError);
    expect(error.message).toContain(`Gagal menulis ${OTHER}`);
    expect(error.message).toContain('EBUSY');
    const text = error.hints.join('\n');
    expect(text).toMatch(/Berkas baru yang SUDAH dibuat[^\n]*: baru\/satu\.txt/);
    expect(text).toMatch(new RegExp(`Dikembalikan ke isi semula: ${FILE}`));
    expect(text).toMatch(new RegExp(`Belum ditulis: ${OTHER}, baru/dua\\.txt`));
    expect(text).toContain('Folder baru');
    expect(text).toContain('baru');
    expect(text).not.toContain('TIDAK bisa dikembalikan');
    // Isi lama (termasuk CRLF) kembali; berkas baru yang sudah dibuat dibiarkan.
    expect(fs.readFile(ABS)).toBe('A\r\nB\r\n');
    expect(fs.readFile(at(OTHER))).toBe('C\n');
    expect(fs.files.has(at('baru/satu.txt'))).toBe(true);
    expect(fs.files.has(at('baru/dua.txt'))).toBe(false);
  });

  test('berkas yang gagal setelah tertulis sebagian ikut dipulihkan', () => {
    const fs = lockedFs({ [ABS]: 'A\nB\n', [at(OTHER)]: 'C\n' }, OTHER, { partial: 'C' });
    const error = run(fs);
    expect(fs.readFile(at(OTHER))).toBe('C\n');
    expect(error.hints.join('\n')).toMatch(
      new RegExp(`Dikembalikan ke isi semula: ${FILE}, ${OTHER}`),
    );
  });

  test('pemulihan yang ikut gagal disebut terang', () => {
    const fs = memoryFs({ [ABS]: 'A\nB\n', [at(OTHER)]: 'C\n' });
    const write = fs.writeFile;
    let locked = false;
    fs.writeFile = (path, content) => {
      if (path.replaceAll('\\', '/').endsWith(OTHER)) locked = true;
      if (locked) throw new Error('EPERM: disk terkunci');
      write(path, content);
    };
    const text = run(fs).hints.join('\n');
    expect(text).toMatch(new RegExp(`TIDAK bisa dikembalikan[^\n]*: ${FILE}`));
  });

  test('berkas baru yang gagal setelah tertulis sebagian didaftar sebagai sisa', () => {
    const fs = lockedFs({ [ABS]: 'A\nB\n', [at(OTHER)]: 'C\n' }, 'baru/dua.txt', {
      partial: 'd',
    });
    const text = run(fs).hints.join('\n');
    expect(text).toMatch(/Berkas baru yang SUDAH dibuat[^\n]*: baru\/satu\.txt, baru\/dua\.txt/);
    expect(fs.readFile(ABS)).toBe('A\nB\n');
    expect(fs.readFile(at(OTHER))).toBe('C\n');
  });

  test('overwrite yang gagal: isi lama dipulihkan, cadangan disebut', () => {
    const fs = lockedFs({ [ABS]: 'lama\n' }, 'catatan.txt', { partial: '' });
    const plan = createPlan(fs, TEST_ROOT, false).overwrite(FILE, 'baru\n', { backup: true });
    let error: CliError | undefined;
    try {
      plan.apply();
    } catch (caught) {
      error = caught as CliError;
    }
    expect(fs.readFile(ABS)).toBe('lama\n');
    expect(error?.hints.join('\n')).toContain(`${FILE}.bak`);
  });
});
