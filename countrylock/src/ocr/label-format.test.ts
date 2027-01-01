import { describe, expect, test } from 'bun:test';
import type { OcrWord } from './assets';
import {
  DEFAULT_LABEL_FORMAT,
  type LabelFormat,
  labelFormatProblem,
  readLabel,
} from './label-format';

function row(y: number, ...tokens: string[]): OcrWord[] {
  let x = 10;
  return tokens.map((text) => {
    const width = Math.max(10, text.length * 10);
    const word: OcrWord = { text, x, y, width, height: 20, confidence: 0.99 };
    x += width + 8;
    return word;
  });
}

function wordAt(text: string, x: number, y: number, width: number, height = 20): OcrWord {
  return { text, x, y, width, height, confidence: 0.99 };
}

describe('labelFormatProblem', () => {
  test('menerima format bawaan', () => {
    expect(labelFormatProblem(DEFAULT_LABEL_FORMAT)).toBeNull();
  });

  test('menerima username tetap dan password dengan {}', () => {
    expect(
      labelFormatProblem({ username: 'root', password: '{pass|pw}', charset: 'upper' }),
    ).toBeNull();
  });

  test('menolak password tanpa {}', () => {
    expect(
      labelFormatProblem({ username: 'admin', password: 'admin', charset: 'upper' }),
    ).not.toBeNull();
  });

  test('menolak pilihan kosong {}', () => {
    expect(
      labelFormatProblem({ username: '{}', password: '{pass}', charset: 'upper' }),
    ).not.toBeNull();
    expect(
      labelFormatProblem({ username: '{user}', password: '{}', charset: 'upper' }),
    ).not.toBeNull();
    expect(
      labelFormatProblem({ username: '{user|}', password: '{pass}', charset: 'upper' }),
    ).not.toBeNull();
  });

  test('menolak kurung { tidak ditutup atau tidak valid', () => {
    expect(
      labelFormatProblem({ username: '{user}', password: '{pass', charset: 'upper' }),
    ).not.toBeNull();
    expect(
      labelFormatProblem({ username: 'user}', password: '{pass}', charset: 'upper' }),
    ).not.toBeNull();
    expect(
      labelFormatProblem({ username: 'pre{user}', password: '{pass}', charset: 'upper' }),
    ).not.toBeNull();
  });

  test('menolak username kosong atau terlalu panjang atau berkarakter kontrol', () => {
    expect(
      labelFormatProblem({ username: '   ', password: '{pass}', charset: 'upper' }),
    ).not.toBeNull();
    expect(
      labelFormatProblem({ username: 'a'.repeat(129), password: '{pass}', charset: 'upper' }),
    ).not.toBeNull();
    expect(
      labelFormatProblem({ username: 'ad\nmin', password: '{pass}', charset: 'upper' }),
    ).not.toBeNull();
  });
});

describe('readLabel', () => {
  test('baca username dan password bawaan dengan charset upper', () => {
    const words = [...row(10, 'User:', 'admin'), ...row(40, 'Password:', 'Ab3xQ')];
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toEqual({
      username: 'admin',
      password: 'AB3XQ',
    });
  });

  test('mempertahankan huruf besar dan kecil pada charset mixed', () => {
    const words = [...row(10, 'User:', 'admin'), ...row(40, 'Password:', 'Ab3xQ')];
    const format: LabelFormat = { ...DEFAULT_LABEL_FORMAT, charset: 'mixed' };
    expect(readLabel(words, format)).toEqual({
      username: 'admin',
      password: 'Ab3xQ',
    });
  });

  test('nilai tepat di bawah label dan pemisah = dengan simbol tetap utuh', () => {
    const words = [
      wordAt('USERNAME', 10, 10, 80, 20),
      wordAt('admin', 10, 35, 50, 20),
      wordAt('pw=K9#z!', 10, 70, 80, 20),
    ];
    const format: LabelFormat = { ...DEFAULT_LABEL_FORMAT, charset: 'mixed' };
    expect(readLabel(words, format)).toEqual({
      username: 'admin',
      password: 'K9#z!',
    });
  });

  test('nilai di bawah memilih kolom yang tumpang tindih horizontal', () => {
    const words = [
      wordAt('USERNAME', 10, 10, 80, 20),
      wordAt('PASSWORD', 150, 10, 80, 20),
      wordAt('admin', 15, 35, 50, 20),
      wordAt('Xy92', 155, 35, 45, 20),
    ];
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toEqual({
      username: 'admin',
      password: 'XY92',
    });
  });

  test('satu kata Password:XY12 dan User.root', () => {
    const words = [...row(40, 'Password:XY12'), ...row(10, 'User.root')];
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toEqual({
      username: 'root',
      password: 'XY12',
    });
  });

  test('username tetap dengan PASSWORD XY12', () => {
    const words = row(10, 'PASSWORD', 'XY12');
    const format: LabelFormat = {
      username: 'root',
      password: '{password|pass|pw}',
      charset: 'upper',
    };
    expect(readLabel(words, format)).toEqual({
      username: 'root',
      password: 'XY12',
    });
  });

  test('label cocok sebagai kata utuh (Passport tidak cocok pass)', () => {
    const words = row(10, 'Passport:', '123');
    const format: LabelFormat = {
      username: 'root',
      password: '{password|pass|pw}',
      charset: 'upper',
    };
    expect(readLabel(words, format)).toBeNull();
  });

  test('token berikutnya yang berupa label dianggap kosong (User: Password: XY12)', () => {
    const words = row(10, 'User:', 'Password:', 'XY12');
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toBeNull();
  });

  test('Password: XY12 saja tanpa username mengembalikan null', () => {
    const words = row(10, 'Password:', 'XY12');
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toBeNull();
  });

  test('mengelompokkan kata dengan tumpang tindih vertikal >= 50%', () => {
    const words = [
      wordAt('admin', 70, 18, 50, 20), // overlap 12/20 = 60%
      wordAt('User:', 10, 10, 50, 20),
      wordAt('Pass:', 10, 40, 50, 20),
      wordAt('QWE1', 70, 42, 45, 20),
    ];
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toEqual({
      username: 'admin',
      password: 'QWE1',
    });
  });

  test('pemisah - di antara label dan nilai diabaikan', () => {
    const words = [...row(10, 'user-admin'), ...row(40, 'pass', '-', 'Ab12')];
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toEqual({
      username: 'admin',
      password: 'AB12',
    });
  });

  test('nilai username > 128 atau password > 256 mengembalikan null', () => {
    const longUser = 'u'.repeat(129);
    const wordsUser = [...row(10, 'User:', longUser), ...row(40, 'Pass:', 'AB12')];
    expect(readLabel(wordsUser, DEFAULT_LABEL_FORMAT)).toBeNull();

    const longPass = 'p'.repeat(257);
    const wordsPass = [...row(10, 'User:', 'admin'), ...row(40, 'Pass:', longPass)];
    expect(readLabel(wordsPass, DEFAULT_LABEL_FORMAT)).toBeNull();
  });

  test('nilai dengan karakter kontrol mengembalikan null', () => {
    const words = [
      wordAt('User:', 10, 10, 50),
      wordAt('adm\u0007in', 70, 10, 60),
      wordAt('Pass:', 10, 40, 50),
      wordAt('AB12', 70, 40, 40),
    ];
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toBeNull();
  });

  test('format tidak valid mengembalikan null', () => {
    const words = [...row(10, 'User:', 'admin'), ...row(40, 'Pass:', 'AB12')];
    expect(
      readLabel(words, { username: '{user}', password: 'fixed', charset: 'upper' }),
    ).toBeNull();
  });

  test('kata label di baris bawah tidak dipakai sebagai nilai', () => {
    const words = [
      wordAt('USER', 10, 10, 50, 20),
      wordAt('PASS:', 10, 35, 50, 20),
      wordAt('AB12', 70, 35, 40, 20),
    ];
    expect(readLabel(words, DEFAULT_LABEL_FORMAT)).toBeNull();
  });
});
