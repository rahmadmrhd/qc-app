import { describe, expect, test } from 'vitest';
import { resolveDeviceTarget, type ViewerProfile } from './target';

const UBNT: ViewerProfile = {
  brandId: 'ubnt-1',
  driver: 'ubiquiti',
  web: '',
  modes: { single: { ip: '192.168.1.20' } },
};
const MIKROTIK: ViewerProfile = {
  brandId: 'mk-1',
  driver: 'mikrotik',
  web: 'http://{ip}:8080/index.html',
  modes: { single: { ip: '192.168.88.1' } },
};

function resolve(
  target: Parameters<typeof resolveDeviceTarget>[0]['target'],
  profiles: ViewerProfile[] | null = [UBNT, MIKROTIK],
  multi: Record<string, { ip: string; brandId: string }> = {},
) {
  return resolveDeviceTarget({ target, profiles, multiDevice: (mac) => multi[mac] ?? null });
}

describe('single', () => {
  test('profil ada, IP sah: URL dari templat profil', () => {
    expect(resolve({ kind: 'single', brandId: 'mk-1' })).toEqual({
      url: 'http://192.168.88.1:8080/index.html',
      host: '192.168.88.1',
    });
  });

  test('templat kosong memakai bawaan driver', () => {
    expect(resolve({ kind: 'single', brandId: 'ubnt-1' })).toEqual({
      url: 'https://192.168.1.20/',
      host: '192.168.1.20',
    });
  });

  test('brandId tak dikenal, bundel null: null', () => {
    expect(resolve({ kind: 'single', brandId: 'tak-ada' })).toBeNull();
    expect(resolve({ kind: 'single', brandId: 'mk-1' }, null)).toBeNull();
  });

  test.each([
    '127.0.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '',
    'router.local',
    '8.8.8.8.1',
  ])('IP %s ditolak', (ip) => {
    const profile = { ...UBNT, modes: { single: { ip } } };
    expect(resolve({ kind: 'single', brandId: 'ubnt-1' }, [profile])).toBeNull();
  });

  test.each([
    'https://evil.example.com/{ip}',
    'https://{ip}@evil.example.com/',
    'https://user:pw@{ip}/',
    'file:///{ip}',
    'javascript:{ip}',
    'https://evil.example.com/',
    'https://{ip}.evil.com/',
  ])('templat berbahaya %s ditolak', (web) => {
    expect(resolve({ kind: 'single', brandId: 'ubnt-1' }, [{ ...UBNT, web }])).toBeNull();
  });
});

describe('multi', () => {
  const MAC = 'AA:BB:CC:DD:EE:01';

  test('MAC ada di snapshot: URL dari profil merk batch dan IP snapshot', () => {
    expect(
      resolve({ kind: 'multi', mac: MAC }, [UBNT], {
        [MAC]: { ip: '192.168.88.77', brandId: 'ubnt-1' },
      }),
    ).toEqual({ url: 'https://192.168.88.77/', host: '192.168.88.77' });
  });

  test('MAC tak ada, merk batch tak ada di bundel, IP tak layak, bundel null: null', () => {
    expect(resolve({ kind: 'multi', mac: MAC }, [UBNT])).toBeNull();
    expect(
      resolve({ kind: 'multi', mac: MAC }, [UBNT], {
        [MAC]: { ip: '192.168.88.77', brandId: 'lain' },
      }),
    ).toBeNull();
    expect(
      resolve({ kind: 'multi', mac: MAC }, [UBNT], {
        [MAC]: { ip: '127.0.0.1', brandId: 'ubnt-1' },
      }),
    ).toBeNull();
    expect(
      resolve({ kind: 'multi', mac: MAC }, null, {
        [MAC]: { ip: '192.168.88.77', brandId: 'ubnt-1' },
      }),
    ).toBeNull();
  });
});
