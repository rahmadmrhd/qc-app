import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OCR_ASSET_VERSION, OCR_BASE_PATH, OCR_FILES } from '@countrylock/ocr/assets';
import { describe, expect, test } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(here, '../../../..');
const assetsDir = resolve(webDir, 'ocr-assets');

describe('aset OCR', () => {
  test('OCR_ASSET_VERSION memuat versi onnxruntime-web terpasang', () => {
    const pkgPath = resolve(webDir, 'node_modules/onnxruntime-web/package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version: string };
    expect(OCR_ASSET_VERSION).toContain(`ort${pkg.version}`);
    expect(OCR_BASE_PATH).toBe(`/ocr/${OCR_ASSET_VERSION}/`);
  });

  test('ketiga berkas model dan kamus ada di web/ocr-assets/', () => {
    for (const fileName of Object.values(OCR_FILES)) {
      expect(existsSync(resolve(assetsDir, fileName)), `${fileName} harus ada`).toBe(true);
    }
    expect(existsSync(resolve(assetsDir, 'LICENSE'))).toBe(true);
    expect(existsSync(resolve(assetsDir, 'SUMBER.md'))).toBe(true);
  });
});
