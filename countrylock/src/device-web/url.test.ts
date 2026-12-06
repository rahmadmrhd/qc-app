import { describe, expect, test } from 'bun:test';
import { deviceWebUrl, isViewableDeviceIp } from './url';

describe('isViewableDeviceIp', () => {
  test('IPv4 privat yang sah diterima', () => {
    expect(isViewableDeviceIp('192.168.88.50')).toBe(true);
  });

  test('loopback, multicast, broadcast, nol, dan bentuk tak sah ditolak', () => {
    for (const ip of [
      '127.0.0.1',
      '0.1.2.3',
      '224.0.0.1',
      '255.255.255.255',
      '999.1.1.1',
      'abc',
      '192.168.1.1/24',
      '',
    ]) {
      expect(isViewableDeviceIp(ip)).toBe(false);
    }
  });
});

describe('deviceWebUrl', () => {
  const ip = '192.168.88.50';

  test('templat Ubiquiti dengan {ip}', () => {
    expect(deviceWebUrl('https://{ip}/', 'ubiquiti', ip)).toBe('https://192.168.88.50/');
  });

  test('templat Mikrotik dengan path dan hash', () => {
    expect(deviceWebUrl('http://{ip}/webfig/#Wireless.WiFi_Interfaces.1', 'mikrotik', ip)).toBe(
      'http://192.168.88.50/webfig/#Wireless.WiFi_Interfaces.1',
    );
  });

  test('port khusus diizinkan', () => {
    expect(deviceWebUrl('https://{ip}:8443/', 'ubiquiti', ip)).toBe('https://192.168.88.50:8443/');
  });

  test('templat kosong jatuh ke aturan per driver', () => {
    expect(deviceWebUrl('', 'ubiquiti', ip)).toBe('https://192.168.88.50/');
    expect(deviceWebUrl('', 'mikrotik', ip)).toBe('http://192.168.88.50/');
  });

  test('host lain, userinfo, skema tak diizinkan, dan templat tanpa {ip} ditolak', () => {
    const bad = [
      'http://evil.example/{ip}',
      'http://{ip}@evil.example/',
      'javascript:{ip}',
      'ftp://{ip}/',
      'http://user:pw@{ip}/',
      'https://192.168.88.1/',
    ];
    for (const template of bad) {
      expect(deviceWebUrl(template, 'ubiquiti', ip)).toBeNull();
    }
  });

  test('IP tak sah menghasilkan null', () => {
    expect(deviceWebUrl('https://{ip}/', 'ubiquiti', '127.0.0.1')).toBeNull();
    expect(deviceWebUrl('', 'mikrotik', 'abc')).toBeNull();
  });
});
