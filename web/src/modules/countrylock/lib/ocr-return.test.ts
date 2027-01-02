import { beforeEach, describe, expect, test } from 'vitest';
import { codeFromQr, keepOcrCode, OCR_RETURN_KEY, takeOcrCode } from './ocr-return';

const code = 'a'.repeat(43);

beforeEach(() => sessionStorage.clear());

describe('kode sambungan ponsel', () => {
  test('dibaca hanya dari tautan /ocr-scan dengan kode sah', () => {
    expect(codeFromQr(`https://qc.example/ocr-scan?code=${code}`)).toBe(code);
    expect(codeFromQr(`https://qc.example/lain?code=${code}`)).toBeNull();
    expect(codeFromQr('https://qc.example/ocr-scan?code=pendek')).toBeNull();
    expect(codeFromQr('bukan tautan')).toBeNull();
  });

  test('bertahan lewat login, dipakai sekali, hanya dari Beranda', () => {
    keepOcrCode('/ocr-scan', { code });
    expect(takeOcrCode('/item')).toBeNull();
    expect(takeOcrCode('/')).toBe(code);
    expect(takeOcrCode('/')).toBeNull();
  });

  test('kode tidak sah atau halaman lain tidak disimpan', () => {
    keepOcrCode('/ocr-scan', { code: '//evil.example' });
    keepOcrCode('/item', { code });
    expect(sessionStorage.getItem(OCR_RETURN_KEY)).toBeNull();
    sessionStorage.setItem(OCR_RETURN_KEY, 'rusak');
    expect(takeOcrCode('/')).toBeNull();
  });
});
