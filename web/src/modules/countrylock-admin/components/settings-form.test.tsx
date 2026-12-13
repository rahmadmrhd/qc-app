import type { ClFileDetailDto, ClFileDto } from '@shared/contract';
import {
  type ClSettings,
  dhcpServerPoolRanges,
  parseSettingsFile,
} from '@shared/countrylock-bundle';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { pickSelect } from '@/test/link-field';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { SettingsForm } from './settings-form';

const MODE = {
  ip: '',
  ipServer: '192.168.88.2',
  connectVia: 'Server',
  interfaceBridge: 'BridgeAll',
} as const;
const NO_NAT = { srcNat: null, dstNat: null } as const;
const SETTINGS: ClSettings = {
  schema: 3,
  router: {
    ip: '192.168.88.2',
    username: 'admin',
    password: 'rahasia-polos',
    interfaceBridge: 'BridgeAll',
  },
  routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
  network: { computerIp: '192.168.88.3', prefixLength: 24 },
  profiles: [
    {
      brandId: 'b-mikrotik',
      driver: 'mikrotik',
      username: 'admin',
      password: '',
      web: 'http://{ip}/',
      modes: { single: { ...MODE, ip: '192.168.88.1' }, multi: MODE },
      nat: NO_NAT,
    },
    {
      brandId: 'b-ubiquiti',
      driver: 'ubiquiti',
      username: 'ubnt',
      password: 'ubnt',
      web: 'https://{ip}/',
      modes: { single: { ...MODE, ip: '192.168.88.50', connectVia: 'Target' }, multi: MODE },
      nat: NO_NAT,
    },
  ],
};

const BRAND_ROWS = [
  { id: 'b-mikrotik', name: 'Mikrotik', status: 'active' },
  { id: 'b-ubiquiti', name: 'Ubiquiti', status: 'active' },
  { id: 'b-lain', name: 'Merk Lain', status: 'active' },
];

function listEntry(): ClFileDto {
  return {
    id: 'set1',
    path: 'settings.json',
    role: 'settings',
    kind: 'text',
    headRev: 2,
    size: 100,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'admin@x.com',
    removed: false,
  };
}

let files: ClFileDto[];
let detail: ClFileDetailDto;
const onDone = vi.fn();

beforeEach(() => {
  installIntersectionObserver();
  onDone.mockReset();
  files = [listEntry()];
  detail = { ...listEntry(), text: `${JSON.stringify(SETTINGS, null, 2)}\n` };
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clFiles.get') return detail;
    if (id === 'clFiles.save') return { ...detail, headRev: 3 };
    if (id === 'clBrands.options') {
      const ids = input.ids as string[] | undefined;
      const query = String(input.query ?? '').toLowerCase();
      return {
        items: BRAND_ROWS.filter((row) =>
          ids ? ids.includes(row.id) : row.name.toLowerCase().includes(query),
        ),
        next: null,
      };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

const form = () => renderInRouter(<SettingsForm onCancel={vi.fn()} onDone={onDone} />);
const saveCall = () =>
  apiMock.mock.calls.find((call) => call[0] === 'clFiles.save')?.[1] as
    | { text: string; baseSeq?: number; expectedUpdatedAt?: string; path: string; role: string }
    | undefined;

describe('SettingsForm', () => {
  test('kredensial router tampil polos (bukan field sandi bertopeng)', async () => {
    await form();
    const password = (await screen.findByLabelText('Sandi router')) as HTMLInputElement;
    expect(password.value).toBe('rahasia-polos');
    expect(password.type).toBe('text');
    expect((screen.getByLabelText('Alamat router jump') as HTMLInputElement).value).toBe(
      '192.168.88.2',
    );
  });

  test('mengubah IP router lalu Simpan menyimpan settings.json kanonik dengan baseSeq dan If-Match', async () => {
    await form();
    const ip = (await screen.findByLabelText('Alamat router jump')) as HTMLInputElement;
    await userEvent.clear(ip);
    await userEvent.type(ip, '192.168.88.9');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveCall()).toBeDefined());
    const sent = saveCall();
    expect(sent).toMatchObject({
      path: 'settings.json',
      role: 'settings',
      baseSeq: 2,
      expectedUpdatedAt: '2026-11-28T01:00:00.000Z',
    });
    const parsed = parseSettingsFile(sent?.text ?? '');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.settings.router.ip).toBe('192.168.88.9');
      expect(parsed.settings.router.password).toBe('rahasia-polos');
      expect(parsed.settings.schema).toBe(3);
      expect(parsed.settings.profiles[1]?.modes.single.ip).toBe('192.168.88.50');
    }
    expect(sent?.text.endsWith('\n')).toBe(true);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  test('IP tak sah ditolak di klien dengan pesan dan tanpa memanggil server', async () => {
    await form();
    const ip = (await screen.findByLabelText('Alamat router jump')) as HTMLInputElement;
    await userEvent.clear(ip);
    await userEvent.type(ip, 'bukan-ip');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(await screen.findByText(/router\.ip bukan alamat IPv4 yang sah/)).toBeTruthy();
    expect(saveCall()).toBeUndefined();
  });

  test('menyimpan pengaturan router tidak mengubah profil, dan tidak ada field profil di halaman', async () => {
    await form();
    const bridge = (await screen.findByLabelText('Nama bridge router')) as HTMLInputElement;
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('combobox', { name: /Merk/ })).toBeNull();
    expect(screen.queryByLabelText(/Username bawaan|Sandi bawaan|IP server/)).toBeNull();
    await userEvent.clear(bridge);
    await userEvent.type(bridge, 'BridgeLain');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveCall()).toBeDefined());
    const parsed = parseSettingsFile(saveCall()?.text ?? '');
    expect(parsed.ok && parsed.settings.profiles).toEqual(SETTINGS.profiles);
  });

  test('profil Merk yang tidak ditemukan: penolakan server tampil beserta saran menghapus profil itu dulu', async () => {
    detail = {
      ...detail,
      text: JSON.stringify({
        ...SETTINGS,
        profiles: [{ ...SETTINGS.profiles[0], brandId: 'b-hilang' }],
      }),
    };
    const handle = apiMock.getMockImplementation();
    apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
      if (id !== 'clFiles.save') return handle?.(id, input);
      throw new ApiError('VALIDATION', 'Merk pada profil tidak ditemukan', 'r1', {
        text: 'Merk pada profil tidak ditemukan',
      });
    });
    await form();
    const username = (await screen.findByLabelText('Username router')) as HTMLInputElement;
    await userEvent.clear(username);
    await userEvent.type(username, 'baru');
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clBrands.options', { ids: ['b-hilang'] }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(await screen.findByText(/hapus profil itu dulu/)).toHaveTextContent(
      'Merk pada profil tidak ditemukan',
    );
    expect((screen.getByLabelText('Username router') as HTMLInputElement).value).toBe('baru');
  });

  test('settings.json dengan brandId kembar di server dianggap rusak: pesan jelas dan tidak dapat disimpan', async () => {
    const duplicated = { ...SETTINGS, profiles: [SETTINGS.profiles[0], SETTINGS.profiles[0]] };
    detail = { ...detail, text: JSON.stringify(duplicated) };
    await form();
    expect(await screen.findByText(/brandId kembar dengan profil lain/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
  });

  test('draf skema 1 menampilkan Alert, memakai router dan jaringan lama, dan tak menimpa sebelum Simpan', async () => {
    const legacy = {
      schema: 1,
      router: SETTINGS.router,
      network: SETTINGS.network,
      brands: {
        mikrotik: {
          label: 'Mikrotik',
          username: 'admin',
          password: '',
          web: 'http://{ip}/',
          modes: SETTINGS.profiles[0]?.modes,
        },
        ubiquiti: {
          label: 'Ubiquiti',
          username: 'ubnt',
          password: 'ubnt',
          web: 'https://{ip}/',
          modes: SETTINGS.profiles[1]?.modes,
        },
      },
    };
    detail = { ...detail, text: `${JSON.stringify(legacy, null, 2)}\n` };
    await form();
    expect(await screen.findByText(/Pengaturan masih skema lama/)).toBeTruthy();
    expect((screen.getByLabelText('Alamat router jump') as HTMLInputElement).value).toBe(
      '192.168.88.2',
    );
    // Belum ada panggilan tulis selama tidak menekan Simpan.
    expect(saveCall()).toBeUndefined();
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveCall()).toBeDefined());
    const parsed = parseSettingsFile(saveCall()?.text ?? '');
    expect(parsed.ok && parsed.settings.schema).toBe(3);
    expect(parsed.ok && parsed.settings.profiles).toEqual([]);
    expect(saveCall()).toMatchObject({ baseSeq: 2 });
  });

  test('revisi basi (412): dialog muat ulang dan isian tidak ditimpa', async () => {
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'clFiles.list') return files;
      if (id === 'clFiles.get') return detail;
      throw new ApiError('CONFLICT', 'Data sudah diubah', '-', undefined, { status: 412 });
    });
    await form();
    const username = (await screen.findByLabelText('Username router')) as HTMLInputElement;
    await userEvent.clear(username);
    await userEvent.type(username, 'baru');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Pengaturan diubah orang lain')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tetap di sini' }));
    expect((screen.getByLabelText('Username router') as HTMLInputElement).value).toBe('baru');
  });

  test('settings.json belum ada: form bawaan yang valid dan Simpan membuat berkas tanpa baseSeq', async () => {
    files = [];
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'clFiles.list') return files;
      if (id === 'clFiles.save') return { ...detail, headRev: 1 };
      throw new Error(`api tak terduga: ${id}`);
    });
    await form();
    await screen.findByLabelText('Alamat router jump');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveCall()).toBeDefined());
    expect(saveCall()?.baseSeq).toBeUndefined();
    expect(parseSettingsFile(saveCall()?.text ?? '').ok).toBe(true);
  });

  test('settings.json rusak di server: pesan jelas dan form tidak menyimpan apa pun', async () => {
    detail = { ...detail, text: '{ rusak' };
    await form();
    expect(await screen.findByText(/settings\.json di server tidak dapat dibaca/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
  });

  describe('Konfigurasi Router', () => {
    test('menambah bridge dari settings.json skema 2 lama, lalu Simpan menulis routerDesired dan schema 3', async () => {
      // settings.json skema 2 lama: tanpa `routerDesired` di root dan tanpa `nat` per profil; `readServerSettings`
      // membacanya langsung sebagai `kind: 'ok'` (bukan 'legacy') dengan default kosong lewat `parseRouterDesired`.
      const schema2 = {
        schema: 2,
        router: SETTINGS.router,
        network: SETTINGS.network,
        profiles: SETTINGS.profiles.map(({ nat, ...rest }) => rest),
      };
      detail = { ...detail, text: JSON.stringify(schema2) };
      await form();
      expect(screen.queryByText(/Pengaturan masih skema lama/)).toBeNull();
      await userEvent.click(await screen.findByRole('button', { name: 'Tambah bridge' }));
      const bridgeName = (await screen.findByLabelText('Nama bridge 1')) as HTMLInputElement;
      await userEvent.type(bridgeName, 'BridgeBaru');
      await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
      await waitFor(() => expect(saveCall()).toBeDefined());
      const parsed = parseSettingsFile(saveCall()?.text ?? '');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.settings.schema).toBe(3);
        expect(parsed.settings.routerDesired.bridges).toEqual([{ name: 'BridgeBaru' }]);
      }
    });

    test('menambah alamat IP: pilihan bridge berasal dari daftar bridge di form state', async () => {
      await form();
      await userEvent.click(await screen.findByRole('button', { name: 'Tambah bridge' }));
      await userEvent.type(await screen.findByLabelText('Nama bridge 1'), 'BridgeAll');
      await userEvent.click(screen.getByRole('button', { name: 'Tambah alamat IP' }));
      await userEvent.type(await screen.findByLabelText('Alamat 1'), '192.168.88.2/24');
      await pickSelect(screen, 'Bridge alamat 1', 'BridgeAll');
      await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
      await waitFor(() => expect(saveCall()).toBeDefined());
      const parsed = parseSettingsFile(saveCall()?.text ?? '');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.settings.routerDesired.addresses).toEqual([
          { address: '192.168.88.2/24', bridge: 'BridgeAll' },
        ]);
      }
    });

    test('DHCP Server poolLabel "all": IP Pool dihitung read-only dari alamat dan DHCP Network yang cocok', async () => {
      await form();
      await userEvent.click(await screen.findByRole('button', { name: 'Tambah bridge' }));
      await userEvent.type(await screen.findByLabelText('Nama bridge 1'), 'BridgeAll');
      await userEvent.click(screen.getByRole('button', { name: 'Tambah alamat IP' }));
      await userEvent.type(await screen.findByLabelText('Alamat 1'), '192.168.88.2/24');
      await pickSelect(screen, 'Bridge alamat 1', 'BridgeAll');
      await userEvent.click(screen.getByRole('button', { name: 'Tambah DHCP Server' }));
      await userEvent.type(await screen.findByLabelText('Nama DHCP Server 1'), 'dhcp1');
      await pickSelect(screen, 'Bridge DHCP Server 1', 'BridgeAll');
      await userEvent.type(screen.getByLabelText('Lease time DHCP Server 1'), '1m');
      // Tanpa DHCP Network yang cocok: pratinjau menampilkan "—".
      expect(screen.getByText('IP Pool: —')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Tambah DHCP Network' }));
      await userEvent.type(await screen.findByLabelText('Subnet 1'), '192.168.88.0/24');
      await userEvent.type(screen.getByLabelText('Gateway 1'), '192.168.88.1');
      const expected = dhcpServerPoolRanges(
        {
          routerDesired: {
            bridges: [{ name: 'BridgeAll' }],
            addresses: [{ address: '192.168.88.2/24', bridge: 'BridgeAll' }],
            dhcpServers: [],
            dhcpNetworks: [{ network: '192.168.88.0/24', gateway: '192.168.88.1' }],
          },
          network: SETTINGS.network,
        },
        { name: 'dhcp1', bridge: 'BridgeAll', poolLabel: 'all', leaseTime: '1m' },
      );
      expect(screen.getByText(`IP Pool: ${expected}`)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
      await waitFor(() => expect(saveCall()).toBeDefined());
      const parsed = parseSettingsFile(saveCall()?.text ?? '');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.settings.routerDesired.dhcpServers).toEqual([
          { name: 'dhcp1', bridge: 'BridgeAll', poolLabel: 'all', leaseTime: '1m' },
        ]);
      }
    });

    test('DHCP Server poolLabel "mikrotik-only": field Alamat IP terkunci menggantikan pratinjau IP Pool', async () => {
      await form();
      await userEvent.click(await screen.findByRole('button', { name: 'Tambah bridge' }));
      await userEvent.type(await screen.findByLabelText('Nama bridge 1'), 'BridgeAll');
      await userEvent.click(screen.getByRole('button', { name: 'Tambah DHCP Server' }));
      await userEvent.type(await screen.findByLabelText('Nama DHCP Server 1'), 'dhcp1');
      await pickSelect(screen, 'Bridge DHCP Server 1', 'BridgeAll');
      await userEvent.type(screen.getByLabelText('Lease time DHCP Server 1'), '1m');
      expect(screen.getByText('IP Pool: —')).toBeInTheDocument();
      await pickSelect(screen, 'Label pool DHCP Server 1', 'Khusus Mikrotik');
      expect(screen.queryByText(/IP Pool:/)).toBeNull();
      await userEvent.type(await screen.findByLabelText('Alamat IP terkunci 1'), '192.168.88.1');
      await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
      await waitFor(() => expect(saveCall()).toBeDefined());
      const parsed = parseSettingsFile(saveCall()?.text ?? '');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.settings.routerDesired.dhcpServers).toEqual([
          {
            name: 'dhcp1',
            bridge: 'BridgeAll',
            poolLabel: 'mikrotik-only',
            leaseTime: '1m',
            lockedAddress: '192.168.88.1',
          },
        ]);
      }
    });

    test('beralih poolLabel dari "mikrotik-only" ke "all" membuang lockedAddress dan menampilkan pratinjau IP Pool lagi', async () => {
      await form();
      await userEvent.click(await screen.findByRole('button', { name: 'Tambah bridge' }));
      await userEvent.type(await screen.findByLabelText('Nama bridge 1'), 'BridgeAll');
      await userEvent.click(screen.getByRole('button', { name: 'Tambah DHCP Server' }));
      await userEvent.type(await screen.findByLabelText('Nama DHCP Server 1'), 'dhcp1');
      await pickSelect(screen, 'Bridge DHCP Server 1', 'BridgeAll');
      await userEvent.type(screen.getByLabelText('Lease time DHCP Server 1'), '1m');
      await pickSelect(screen, 'Label pool DHCP Server 1', 'Khusus Mikrotik');
      await userEvent.type(await screen.findByLabelText('Alamat IP terkunci 1'), '192.168.88.1');
      // Beralih kembali ke "Semua": lockedAddress dibuang dan pratinjau IP Pool muncul lagi.
      await pickSelect(screen, 'Label pool DHCP Server 1', 'Semua');
      expect(screen.queryByLabelText('Alamat IP terkunci 1')).toBeNull();
      expect(screen.getByText('IP Pool: —')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
      await waitFor(() => expect(saveCall()).toBeDefined());
      const parsed = parseSettingsFile(saveCall()?.text ?? '');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.settings.routerDesired.dhcpServers[0]).toEqual({
          name: 'dhcp1',
          bridge: 'BridgeAll',
          poolLabel: 'all',
          leaseTime: '1m',
        });
      }
    });

    test('bridge yatim (dihapus/diganti nama) tetap tampil dengan penanda, bukan kosong', async () => {
      // Simulasikan data lama: alamat IP merujuk bridge yang sudah tidak ada di daftar Bridge saat ini.
      const withOrphan = {
        ...SETTINGS,
        routerDesired: {
          bridges: [{ name: 'BridgeBaru' }],
          addresses: [{ address: '192.168.88.2/24', bridge: 'BridgeLama' }],
          dhcpServers: [{ name: 'dhcp1', bridge: 'BridgeLama', poolLabel: 'all', leaseTime: '1m' }],
          dhcpNetworks: [],
        },
      };
      detail = { ...detail, text: JSON.stringify(withOrphan) };
      await form();
      const addressBridge = (await screen.findByLabelText('Bridge alamat 1')) as HTMLInputElement;
      expect(addressBridge.value).toBe('BridgeLama (tidak ada di daftar bridge)');
      const dhcpBridge = (await screen.findByLabelText('Bridge DHCP Server 1')) as HTMLInputElement;
      expect(dhcpBridge.value).toBe('BridgeLama (tidak ada di daftar bridge)');
    });

    test('menghapus baris bridge membuangnya dari daftar', async () => {
      await form();
      await userEvent.click(await screen.findByRole('button', { name: 'Tambah bridge' }));
      await userEvent.type(await screen.findByLabelText('Nama bridge 1'), 'Sementara');
      await userEvent.click(screen.getByRole('button', { name: 'Hapus bridge 1' }));
      expect(screen.queryByLabelText('Nama bridge 1')).toBeNull();
    });
  });
});
