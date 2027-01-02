import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { OCR_BASE_PATH, OCR_FILES, OCR_RUNTIME_FILES } from '../../countrylock/src/ocr/assets';
import { removeTempDirSync } from '../test-support/safe-rm';
import {
  baselineManifestProblem,
  baselineOcrProblem,
  canRun,
  exeBrandingProblem,
  parseArch,
  unpackedDirName,
} from './verify-pack-args';

describe('parseArch', () => {
  test('tanpa argumen = x64 (perilaku lama)', () => {
    expect(parseArch([])).toBe('x64');
  });

  test('--arch <nilai> dan --arch=<nilai>', () => {
    expect(parseArch(['--arch', 'arm64'])).toBe('arm64');
    expect(parseArch(['--arch=arm64'])).toBe('arm64');
    expect(parseArch(['--arch', 'x64'])).toBe('x64');
  });

  test('nilai tak dikenal atau tanpa nilai ditolak', () => {
    expect(() => parseArch(['--arch', 'ia32'])).toThrow();
    expect(() => parseArch(['--arch'])).toThrow();
    expect(() => parseArch(['--arch='])).toThrow();
  });
});

describe('unpackedDirName', () => {
  test('nama folder hasil electron-builder --dir per arsitektur', () => {
    expect(unpackedDirName('x64')).toBe('win-unpacked');
    expect(unpackedDirName('arm64')).toBe('win-arm64-unpacked');
  });
});

describe('canRun', () => {
  test('x64 dapat dijalankan di host x64 dan arm64 (emulasi); arm64 hanya di host arm64', () => {
    expect(canRun('x64', 'x64')).toBe(true);
    expect(canRun('x64', 'arm64')).toBe(true);
    expect(canRun('arm64', 'arm64')).toBe(true);
    expect(canRun('arm64', 'x64')).toBe(false);
  });
});

describe('baselineManifestProblem (UI dasar harus membawa ui-manifest.json yang sah)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'qc-verify-pack-'));
    mkdirSync(join(dir, 'ui-baseline'));
  });
  afterEach(() => {
    removeTempDirSync(dir);
  });
  const manifest = JSON.stringify({
    uiVersion: 'a'.repeat(64),
    minBridge: 2,
    files: [{ path: 'index.html', sha256: 'b'.repeat(64), size: 3 }],
    createdAt: 1234,
  });

  test('manifest sah = tanpa masalah', () => {
    writeFileSync(join(dir, 'ui-baseline', 'ui-manifest.json'), manifest);
    expect(baselineManifestProblem(join(dir, 'ui-baseline'))).toBeNull();
  });

  test('tanpa manifest = masalah (installer tak membawa penanda urutan UI dasar)', () => {
    expect(baselineManifestProblem(join(dir, 'ui-baseline'))).toMatch(/ui-manifest\.json/);
  });

  test('manifest rusak atau bentuk salah = masalah', () => {
    writeFileSync(join(dir, 'ui-baseline', 'ui-manifest.json'), '{ rusak');
    expect(baselineManifestProblem(join(dir, 'ui-baseline'))).not.toBeNull();
    writeFileSync(join(dir, 'ui-baseline', 'ui-manifest.json'), '{"uiVersion":"x"}');
    expect(baselineManifestProblem(join(dir, 'ui-baseline'))).not.toBeNull();
  });
});

describe('nama dan ikon exe', () => {
  const image = Buffer.from('GAMBAR-IKON');
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 4);
  header.writeUInt32LE(image.length, 14);
  header.writeUInt32LE(22, 18);
  const ico = Buffer.concat([header, image]);
  const name = Buffer.from('QC App (Desktop)', 'utf16le');

  test('sah bila nama dan semua gambar ikon ada', () => {
    expect(exeBrandingProblem(Buffer.concat([name, image]), ico, 'QC App (Desktop)')).toBeNull();
  });

  test('menolak nama tanpa (Desktop) atau ikon lain', () => {
    expect(exeBrandingProblem(image, ico, 'QC App (Desktop)')).toContain('nama');
    expect(exeBrandingProblem(name, ico, 'QC App (Desktop)')).toContain('ikon');
  });
});

describe('baselineOcrProblem (aset OCR di UI dasar harus lengkap)', () => {
  let dir: string;
  const required = [...Object.values(OCR_FILES), ...Object.values(OCR_RUNTIME_FILES)];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'qc-verify-pack-ocr-'));
  });
  afterEach(() => {
    removeTempDirSync(dir);
  });

  test('semua berkas ocr/<versi>/ ada = tanpa masalah', () => {
    const ocrDir = join(dir, 'ui-baseline', ...OCR_BASE_PATH.split('/').filter(Boolean));
    mkdirSync(ocrDir, { recursive: true });
    for (const name of required) writeFileSync(join(ocrDir, name), 'x');
    expect(baselineOcrProblem(join(dir, 'ui-baseline'))).toBeNull();
  });

  test('tanpa folder atau kurang berkas = masalah menyebut nama berkas yang hilang', () => {
    expect(baselineOcrProblem(join(dir, 'ui-baseline'))).toContain(required[0] as string);
    const ocrDir = join(dir, 'ui-baseline', ...OCR_BASE_PATH.split('/').filter(Boolean));
    mkdirSync(ocrDir, { recursive: true });
    for (const name of required.slice(1)) writeFileSync(join(ocrDir, name), 'x');
    const problem = baselineOcrProblem(join(dir, 'ui-baseline'));
    expect(problem).toContain(required[0] as string);
  });
});
