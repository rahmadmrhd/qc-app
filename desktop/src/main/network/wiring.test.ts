// Penjaga pemasangan layanan jaringan di index.ts (berkas itu sendiri tak dites): `start()` harus dipanggil tepat sekali
// di urutan start-up setelah semua dependensi terpasang, bukan di dalam `emitAuth` (yang dipanggil tiap status login
// berubah, sehingga layanan akan mulai terlalu dini).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');

describe('index.ts: layanan jaringan', () => {
  test('networkService.start() dipanggil tepat sekali, bukan di dalam emitAuth', () => {
    expect(source.match(/networkService\.start\(\)/g)).toHaveLength(1);
    const emitStart = source.indexOf('const emitAuth =');
    const emitEnd = source.indexOf('};', emitStart);
    expect(emitStart).toBeGreaterThan(0);
    expect(source.slice(emitStart, emitEnd)).not.toContain('networkService');
  });

  test('start() sesudah syncBackground() awal dan pendaftaran will-quit, stop() ada di will-quit', () => {
    const start = source.indexOf('networkService.start()');
    const lastSync = source.lastIndexOf('syncBackground();', start);
    const willQuit = source.indexOf("app.on('will-quit'");
    expect(lastSync).toBeGreaterThan(willQuit);
    const quitBlock = source.slice(willQuit, source.indexOf('});', willQuit));
    expect(quitBlock).toContain('networkService.stop()');
    // Jarak ke syncBackground() terakhir hanya komentar; tak ada pernyataan lain di antaranya.
    const between = source.slice(lastSync + 'syncBackground();'.length, start);
    expect(between.replace(/\/\/[^\n]*/g, '').trim()).toBe('');
  });
});
