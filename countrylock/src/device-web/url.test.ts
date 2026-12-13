import { describe, expect, test } from 'bun:test';
import { deviceWebUrl, isViewableDeviceIp } from './url';

describe('isViewableDeviceIp', () => {
  test('IPv4 privat yang sah diterima (10/8, 172.16/12, 192.168/16, link-local 169.254/16)', () => {
    for (const ip of [
      '192.168.88.50',
      '192.168.0.1',
      '10.0.0.5',
      '10.255.255.254',
      '172.16.0.1',
      '172.31.255.254',
      '169.254.1.1',
    ]) {
      expect(isViewableDeviceIp(ip)).toBe(true);
    }
  });

  test('IP publik dan rentang di luar privat ditolak (keputusan pemilik 2026-12-07)', () => {
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '203.0.113.5',
      '172.15.255.255',
      '172.32.0.1',
      '192.167.1.1',
      '192.169.1.1',
      '100.64.0.1',
      '169.253.1.1',
      '169.255.1.1',
      '11.0.0.1',
    ]) {
      expect(isViewableDeviceIp(ip)).toBe(false);
    }
  });

  test('deviceWebUrl menolak IP publik walau templat sah', () => {
    expect(deviceWebUrl('https://{ip}/', 'ubiquiti', '8.8.8.8')).toBeNull();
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
