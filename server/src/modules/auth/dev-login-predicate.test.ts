import { describe, expect, test } from 'bun:test';
import { type DevLoginProbe, devLoginEmailOf } from './routes';

/** Predikat murni (tanpa DB): satu definisi untuk `/auth/dev-login` dan `/auth/desktop/start`. */
const base: DevLoginProbe = {
  devLoginEmail: 'dev@example.test',
  peerAddress: '127.0.0.1',
  cfConnectingIp: undefined,
  url: 'http://localhost:8788/auth/dev-login',
};

describe('devLoginEmailOf', () => {
  test('semua syarat terpenuhi: email dari konfigurasi (dipangkas)', () => {
    expect(devLoginEmailOf(base)).toBe('dev@example.test');
    expect(devLoginEmailOf({ ...base, devLoginEmail: '  dev@example.test ' })).toBe(
      'dev@example.test',
    );
  });

  test('host lokal: localhost, 127.0.0.1, [::1]', () => {
    for (const url of [
      'http://localhost:8788/x',
      'http://127.0.0.1:8788/x',
      'http://[::1]:8788/x',
    ]) {
      expect(devLoginEmailOf({ ...base, url }), url).toBe('dev@example.test');
    }
  });

  test('tanpa DEV_LOGIN_EMAIL (undefined, kosong, spasi) = null', () => {
    for (const devLoginEmail of [undefined, '', '   ']) {
      expect(devLoginEmailOf({ ...base, devLoginEmail })).toBeNull();
    }
  });

  test('peer bukan loopback atau tak diketahui = null', () => {
    for (const peerAddress of ['203.0.113.7', '::ffff:203.0.113.7', '172.18.0.1', '', undefined]) {
      expect(devLoginEmailOf({ ...base, peerAddress }), String(peerAddress)).toBeNull();
    }
  });

  test('lewat reverse proxy (ada CF-Connecting-IP) = null', () => {
    expect(devLoginEmailOf({ ...base, cfConnectingIp: '198.51.100.9' })).toBeNull();
    expect(devLoginEmailOf({ ...base, cfConnectingIp: '' })).toBeNull();
  });

  test('host bukan lokal = null', () => {
    for (const url of [
      'https://qc.test/x',
      'https://qc.example.com/x',
      'http://localhost.evil.example/x',
      'https://127.0.0.1.evil.example/x',
    ]) {
      expect(devLoginEmailOf({ ...base, url }), url).toBeNull();
    }
  });
});
