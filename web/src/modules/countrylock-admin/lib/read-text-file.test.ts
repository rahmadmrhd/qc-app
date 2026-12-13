import { describe, expect, test } from 'vitest';
import { readTextFile } from './read-text-file';

describe('readTextFile', () => {
  test('teks UTF-8 sah dibaca utuh', async () => {
    expect(await readTextFile(new File([':put 1\r\n'], 'a.rsc'))).toEqual({
      ok: true,
      text: ':put 1\r\n',
    });
  });

  test('tepat 200 KB masih diterima', async () => {
    const result = await readTextFile(new File([new Uint8Array(200 * 1024).fill(0x61)], 'x'));
    expect(result.ok).toBe(true);
  });

  test.each([
    ['bukan UTF-8', new Uint8Array([0xff, 0xfe, 0x00, 0x41]), 'Berkas bukan teks UTF-8'],
    ['karakter kontrol', new Uint8Array([0x61, 0x00, 0x62]), 'Berkas memuat karakter kontrol'],
    [
      'karakter tersembunyi',
      new TextEncoder().encode('a\nb\u200B'),
      'Baris 2 memuat karakter tersembunyi',
    ],
    ['lebih dari 200 KB', new Uint8Array(200 * 1024 + 1).fill(0x61), 'Berkas teks maksimal 200 KB'],
  ])('ditolak: %s', async (_nama, bytes, pesan) => {
    const result = await readTextFile(new File([bytes], 'x'));
    expect(result.ok).toBe(false);
    expect((result as { message: string }).message).toContain(pesan);
  });
});
