import { describe, expect, test } from 'bun:test';
import sharp from 'sharp';
import { RESIZE_CONCURRENCY, resizeImage } from './resize';

const png = (w: number, h: number): Promise<Uint8Array> =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#336699' } })
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b));

describe('resizeImage', () => {
  test('gambar besar mengecil dengan rasio terjaga dan keluar WebP', async () => {
    const out = await resizeImage(await png(2000, 1000), 640);
    expect(out.mime).toBe('image/webp');
    const meta = await sharp(out.bytes).metadata();
    expect(meta.format).toBe('webp');
    expect([meta.width, meta.height]).toEqual([640, 320]);
  });

  test('gambar kecil tidak diperbesar', async () => {
    const meta = await sharp((await resizeImage(await png(100, 50), 640)).bytes).metadata();
    expect([meta.width, meta.height]).toEqual([100, 50]);
  });

  test('orientasi EXIF dihormati', async () => {
    const jpeg = await sharp({
      create: { width: 400, height: 200, channels: 3, background: '#aa0000' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const meta = await sharp((await resizeImage(new Uint8Array(jpeg), 160)).bytes).metadata();
    // 400x200 diputar 90°: tinggi menjadi sisi panjang.
    expect([meta.width, meta.height]).toEqual([80, 160]);
  });

  test('melebihi batas piksel ditolak tanpa membocorkan detail', async () => {
    const bomb = await png(8000, 7000); // 56 juta piksel, mengompres kecil
    const err = await resizeImage(bomb, 160).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'VALIDATION', message: 'Gambar tidak dapat diproses' });
  });

  test('berkas bukan gambar ditolak', async () => {
    const err = await resizeImage(new TextEncoder().encode('bukan gambar'), 160).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'VALIDATION' });
  });

  test('tidak lebih dari RESIZE_CONCURRENCY berjalan sekaligus', async () => {
    const src = await png(1500, 1500);
    let active = 0;
    let peak = 0;
    // Penghitung lewat polling: resizeImage tak memberi kait, jadi ukur dari luar lewat antrean sharp.
    const timer = setInterval(() => {
      active = sharp.counters().process;
      peak = Math.max(peak, active);
    }, 1);
    await Promise.all(Array.from({ length: 8 }, () => resizeImage(src, 1280)));
    clearInterval(timer);
    expect(peak).toBeLessThanOrEqual(RESIZE_CONCURRENCY);
  });
});
