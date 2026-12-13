import type { ClDriver, ClMode, ClProfile, ClSettings } from '@shared/countrylock-bundle';

function defaultMode(): ClMode {
  return { ip: '', ipServer: '192.168.88.2', connectVia: 'Target', interfaceBridge: 'bridge1' };
}

/** Profil baru untuk satu Merk: kredensial bawaan menurut driver; admin menyesuaikannya sebelum menerbitkan bundel. */
export function defaultProfile(brandId: string, driver: ClDriver): ClProfile {
  const mikrotik = driver === 'mikrotik';
  return {
    brandId,
    driver,
    username: mikrotik ? 'admin' : 'ubnt',
    password: mikrotik ? '' : 'ubnt',
    web: mikrotik ? 'http://{ip}/' : 'https://{ip}/',
    modes: { single: defaultMode(), multi: defaultMode() },
    nat: { srcNat: null, dstNat: null },
  };
}

/**
 * Pengaturan bawaan bila `settings.json` belum ada di draf: IP router jump dan komputer satu segmen /24, tanpa profil
 * (admin menambah profil per Merk) dan tanpa keadaan router diinginkan (bridge/IP/DHCP kosong; admin mengisinya di
 * bagian "Konfigurasi Router"). Admin wajib menyesuaikannya dengan jaringan sebenarnya sebelum menerbitkan bundel.
 */
export function defaultSettings(): ClSettings {
  return {
    schema: 3,
    router: { ip: '192.168.88.2', username: 'admin', password: '', interfaceBridge: 'bridge1' },
    routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    network: { computerIp: '192.168.88.3', prefixLength: 24 },
    profiles: [],
  };
}
