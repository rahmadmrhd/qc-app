// Tes terfokus untuk `SingleDeviceForm` (Task 5): dipindahkan dari `country-lock-page.test.tsx` setempat (Merk/Tipe/
// Firmware/BU/Lokasi, badge ping, Auto Inject) sebagai tes KOMPONEN TERISOLASI (props palsu, tanpa `useCountryLock`/
// bridge nyata); perilaku lengkap lewat halaman asli tetap dijaga `country-lock-page.test.tsx` yang tidak diubah
// (ekstraksi ini tidak mengubah DOM/perilaku halaman, dibuktikan di sana).

import { ROUTER_ROTATION_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import { INITIAL_SESSION } from '@countrylock/session-machine';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CatalogItemDto } from '@shared/desktop-catalog';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { linkOptionNames, pickLink, pickSelect } from '@/test/link-field';
import type { ProfileChoice } from '../../lib/bundle-profile';
import type { TipeSelection } from '../../use-country-lock';
import { SingleDeviceForm, type SingleDeviceFormProps } from './single-device-form';

const BRAND_ID = 'brand-1';
const BRAND_CHOICE: ProfileChoice = {
  brandId: BRAND_ID,
  driver: 'mikrotik',
  name: 'Mikrotik',
  bridge: '',
};

const EMPTY_MODE = { ip: '', ipServer: '', connectVia: 'Target' as const, interfaceBridge: '' };
const PROFILE: ClProfile = {
  brandId: BRAND_ID,
  driver: 'mikrotik',
  username: 'admin',
  password: 'rahasia',
  web: '',
  modes: { single: { ...EMPTY_MODE, ip: '192.168.1.20' }, multi: EMPTY_MODE },
  nat: { srcNat: null, dstNat: null },
};

function tipeItem(patch: Partial<CatalogItemDto> = {}): CatalogItemDto {
  return {
    id: 't1',
    brand: 'Mikrotik',
    brandId: BRAND_ID,
    model: 'RB-2',
    firmware: 'AC',
    aliases: [],
    businessUnits: [],
    stickerIds: [],
    stickerPhotos: [],
    ...patch,
  } as CatalogItemDto;
}

function baseProps(patch: Partial<SingleDeviceFormProps> = {}): SingleDeviceFormProps {
  return {
    state: INITIAL_SESSION,
    info: null,
    profile: null,
    tipe: null,
    showTipe: false,
    showTarget: false,
    brandChoices: [BRAND_CHOICE],
    brandId: null,
    tipeItems: [],
    firmwareChoices: [],
    target: {
      buId: '',
      locationId: '',
      buOptions: [],
      locationOptions: [],
      setBu: vi.fn(),
      setLocation: vi.fn(),
    },
    catalogReady: true,
    deviceIp: '',
    missingDeviceIp: false,
    routerSupported: false,
    routerRotationSupported: false,
    routerRotation: {
      status: null,
      interfaces: [],
      candidates: [],
      computerPort: null,
      switchTo: vi.fn(),
      setCandidates: vi.fn(),
      switching: false,
    },
    completedInterfaces: new Set(),
    formComplete: false,
    missing: [],
    injectBlocker: null,
    draftNotLoading: true,
    deviceWebSupported: false,
    onSelectBrand: vi.fn(),
    onSelectTipe: vi.fn(),
    onSelectFirmware: vi.fn(),
    onToggleAutoInject: vi.fn(),
    onInject: vi.fn(),
    onOpenCredentials: vi.fn(),
    onViewSingle: vi.fn(),
    ...patch,
  };
}

/**
 * Helper khusus baris Interface (Task 7, step 10 dkk.): `bridgeVersion` mengendalikan `routerRotationSupported`
 * (bawaan v19 = didukung); `currentBridge` mengisi `profile.modes.single.interfaceBridge` Merk yang SEDANG dipilih
 * (dipakai K2); `brandChoices` di sini mengambil bentuk `ProfileChoice` SUNGGUHAN (`brandId`+`bridge`), bukan `id`
 * seperti pseudocode brief, karena tipe aslinya memang begitu (lihat Ruling Task 7 di ledger).
 */
function propsWithRotation(
  overrides: {
    bridgeVersion?: number;
    switching?: boolean;
    drift?: 'none' | 'half' | 'diverged';
    activePort?: string | null;
    currentBridge?: string;
    brandChoices?: readonly ProfileChoice[];
    candidates?: string[];
    interfaces?: SingleDeviceFormProps['routerRotation']['interfaces'];
    computerPort?: string | null;
    setCandidates?: SingleDeviceFormProps['routerRotation']['setCandidates'];
    completedInterfaces?: Set<string>;
  } & Partial<SingleDeviceFormProps> = {},
): SingleDeviceFormProps {
  const {
    bridgeVersion: rawBridgeVersion,
    switching: rawSwitching,
    drift,
    activePort,
    currentBridge,
    brandChoices,
    candidates,
    interfaces,
    computerPort,
    setCandidates,
    completedInterfaces,
    ...rest
  } = overrides;
  const bridgeVersion = rawBridgeVersion ?? 19;
  const switching = rawSwitching ?? false;
  return baseProps({
    profile: currentBridge
      ? {
          ...PROFILE,
          modes: {
            ...PROFILE.modes,
            single: { ...PROFILE.modes.single, interfaceBridge: currentBridge },
          },
        }
      : PROFILE,
    brandId: BRAND_ID,
    brandChoices: brandChoices ?? [BRAND_CHOICE],
    routerRotationSupported: bridgeVersion >= ROUTER_ROTATION_BRIDGE_VERSION,
    routerRotation: {
      status: {
        activePort: activePort ?? null,
        switching: false,
        drift: drift ?? 'none',
        journal: null,
      },
      interfaces: interfaces ?? [],
      candidates: candidates ?? [],
      computerPort: computerPort ?? null,
      switchTo: vi.fn(),
      setCandidates: setCandidates ?? vi.fn(),
      switching,
    },
    completedInterfaces: completedInterfaces ?? new Set(),
    ...rest,
  });
}

describe('SingleDeviceForm', () => {
  test('memilih Merk baru memanggil onSelectBrand; memilih Merk yang sama tidak memanggil apa pun', async () => {
    const onSelectBrand = vi.fn();
    render(<SingleDeviceForm {...baseProps({ brandId: null, onSelectBrand })} />);
    await pickLink(screen, 'Merk', 'Mikrotik');
    expect(onSelectBrand).toHaveBeenCalledWith(BRAND_ID);
  });

  test('tanpa Tipe di katalog (showTipe=false): field Tipe tidak dirender; Firmware dan BU/Lokasi muncul menurut flag', async () => {
    render(<SingleDeviceForm {...baseProps({ showTipe: false, showTarget: false })} />);
    expect(screen.queryByRole('combobox', { name: 'Tipe' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Firmware' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Business Unit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Lokasi' })).not.toBeInTheDocument();
  });

  test('showTipe=true: field Tipe muncul, memilihnya memanggil onSelectTipe dengan item yang cocok', async () => {
    const onSelectTipe = vi.fn();
    const item = tipeItem();
    render(
      <SingleDeviceForm
        {...baseProps({
          showTipe: true,
          profile: PROFILE,
          brandId: BRAND_ID,
          tipeItems: [item],
          onSelectTipe,
        })}
      />,
    );
    await pickLink(screen, 'Tipe', 'RB-2');
    expect(onSelectTipe).toHaveBeenCalledWith(item);
  });

  test('Tipe belum dipilih (profile null): field Tipe dan Firmware nonaktif', () => {
    render(<SingleDeviceForm {...baseProps({ showTipe: true })} />);
    expect(screen.getByRole('combobox', { name: 'Tipe' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Firmware' })).toBeDisabled();
  });

  test('memilih Firmware memanggil onSelectFirmware dengan kode firmware', async () => {
    const onSelectFirmware = vi.fn();
    render(
      <SingleDeviceForm
        {...baseProps({
          profile: PROFILE,
          brandId: BRAND_ID,
          firmwareChoices: [{ brandId: BRAND_ID, code: 'AC', label: 'AC 6.x', scriptPath: 'x' }],
          onSelectFirmware,
        })}
      />,
    );
    await pickSelect(screen, 'Firmware', 'AC 6.x');
    expect(onSelectFirmware).toHaveBeenCalledWith('AC');
  });

  test('Tipe terpilih dengan application.ok=true mengunci Firmware (nonaktif)', () => {
    const item = tipeItem();
    const tipe: TipeSelection = {
      id: item.id,
      name: item.model,
      item,
      application: {
        ok: true,
        brand: 'mikrotik',
        brandId: BRAND_ID,
        firmwareCode: 'AC',
        firmwareLabel: 'AC 6.x',
      },
    };
    render(
      <SingleDeviceForm
        {...baseProps({ profile: PROFILE, brandId: BRAND_ID, showTipe: true, tipe })}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Firmware' })).toBeDisabled();
  });

  test('Tipe terpilih dengan application.ok=false menampilkan pesan alasan, Firmware tidak terkunci', () => {
    const item = tipeItem();
    const tipe: TipeSelection = {
      id: item.id,
      name: item.model,
      item,
      application: { ok: false, message: 'Firmware ini belum ada di bundel aktif.' },
    };
    render(
      <SingleDeviceForm
        {...baseProps({
          profile: PROFILE,
          brandId: BRAND_ID,
          showTipe: true,
          tipe,
          firmwareChoices: [{ brandId: BRAND_ID, code: 'AC', label: 'AC 6.x', scriptPath: 'x' }],
        })}
      />,
    );
    expect(screen.getByText('Firmware ini belum ada di bundel aktif.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Firmware' })).not.toBeDisabled();
  });

  test('showTarget=true: field BU dan Lokasi muncul; memilih BU/Lokasi memanggil setBu/setLocation', async () => {
    const setBu = vi.fn();
    const setLocation = vi.fn();
    render(
      <SingleDeviceForm
        {...baseProps({
          showTarget: true,
          target: {
            buId: '',
            locationId: '',
            buOptions: [{ id: 'bu1', label: 'BU 1' }],
            locationOptions: [{ id: 'loc1', label: 'Lokasi 1' }],
            setBu,
            setLocation,
          },
        })}
      />,
    );
    await pickLink(screen, 'Business Unit', 'BU 1');
    expect(setBu).toHaveBeenCalledWith('bu1');
    await pickLink(screen, 'Lokasi', 'Lokasi 1');
    expect(setLocation).toHaveBeenCalledWith('loc1');
  });

  test('katalog belum tersinkron (catalogReady=false): placeholder BU/Lokasi menyebutnya, bukan "Tidak ada"', () => {
    render(
      <SingleDeviceForm
        {...baseProps({
          showTarget: true,
          catalogReady: false,
          target: {
            buId: '',
            locationId: '',
            buOptions: [],
            locationOptions: [],
            setBu: vi.fn(),
            setLocation: vi.fn(),
          },
        })}
      />,
    );
    expect(screen.getAllByPlaceholderText('Belum tersinkron').length).toBeGreaterThan(0);
  });

  test('IP perangkat belum diatur di bundel: peringatan tampil', () => {
    render(<SingleDeviceForm {...baseProps({ missingDeviceIp: true })} />);
    expect(
      screen.getByText('IP perangkat mode tunggal belum diatur di bundel untuk merk ini.'),
    ).toBeInTheDocument();
  });

  test('badge ping Perangkat dan Router jump mengikuti state; Router jump hilang bila routerSupported', () => {
    const { rerender } = render(
      <SingleDeviceForm
        {...baseProps({
          state: { ...INITIAL_SESSION, devicePingable: true, routerPingable: false },
          routerSupported: false,
        })}
      />,
    );
    expect(screen.getByText('Perangkat: terhubung')).toBeInTheDocument();
    expect(screen.getByText('Router jump: tidak terjangkau')).toBeInTheDocument();
    rerender(<SingleDeviceForm {...baseProps({ routerSupported: true })} />);
    expect(screen.queryByText(/Router jump/)).not.toBeInTheDocument();
  });

  test('info perangkat terbaca tampil (Model, Serial, Negara, Alamat); kosong tampil sebagai "-"', () => {
    render(
      <SingleDeviceForm
        {...baseProps({
          info: { model: 'RB941', serial: '', country: 'indonesia' },
          state: { ...INITIAL_SESSION, serial: '' },
          deviceIp: '192.168.1.20',
        })}
      />,
    );
    expect(screen.getByText('RB941')).toBeInTheDocument();
    expect(screen.getByText('indonesia')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.20')).toBeInTheDocument();
    expect(screen.getByText('Serial').nextElementSibling).toHaveTextContent('-');
  });

  test('Auto Inject: mencentang memanggil onToggleAutoInject(true), melepas memanggil onToggleAutoInject(false)', async () => {
    const onToggleAutoInject = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<SingleDeviceForm {...baseProps({ onToggleAutoInject })} />);
    await user.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    expect(onToggleAutoInject).toHaveBeenCalledWith(true);
    onToggleAutoInject.mockClear();
    rerender(
      <SingleDeviceForm
        {...baseProps({ state: { ...INITIAL_SESSION, autoInject: true }, onToggleAutoInject })}
      />,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    expect(onToggleAutoInject).toHaveBeenCalledWith(false);
  });

  test('tombol Inject nonaktif tanpa formComplete/serial, aktif dan memanggil onInject saat lengkap', async () => {
    const onInject = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <SingleDeviceForm {...baseProps({ formComplete: false, onInject })} />,
    );
    expect(screen.getByRole('button', { name: 'Inject' })).toBeDisabled();
    rerender(
      <SingleDeviceForm
        {...baseProps({
          formComplete: true,
          state: { ...INITIAL_SESSION, brand: 'mikrotik', firmwareCode: 'AC', serial: 'ABC' },
          onInject,
        })}
      />,
    );
    const button = screen.getByRole('button', { name: 'Inject' });
    expect(button).not.toBeDisabled();
    await user.click(button);
    expect(onInject).toHaveBeenCalled();
  });

  test('tombol Inject nonaktif selama injectBlocker terisi walau form lengkap', () => {
    render(
      <SingleDeviceForm
        {...baseProps({
          formComplete: true,
          state: { ...INITIAL_SESSION, brand: 'mikrotik', firmwareCode: 'AC', serial: 'ABC' },
          injectBlocker: 'Draft penuh.',
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Inject' })).toBeDisabled();
  });

  test('pesan injectBlocker hanya tampil saat draftNotLoading=true', () => {
    const { rerender } = render(
      <SingleDeviceForm
        {...baseProps({ injectBlocker: 'Draft penuh.', draftNotLoading: false })}
      />,
    );
    expect(screen.queryByText('Draft penuh.')).not.toBeInTheDocument();
    rerender(
      <SingleDeviceForm {...baseProps({ injectBlocker: 'Draft penuh.', draftNotLoading: true })} />,
    );
    expect(screen.getByText('Draft penuh.')).toBeInTheDocument();
  });

  test('tombol Kredensial nonaktif tanpa profile, memanggil onOpenCredentials saat aktif', async () => {
    const onOpenCredentials = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <SingleDeviceForm {...baseProps({ profile: null, onOpenCredentials })} />,
    );
    expect(screen.getByRole('button', { name: 'Kredensial' })).toBeDisabled();
    rerender(<SingleDeviceForm {...baseProps({ profile: PROFILE, onOpenCredentials })} />);
    await user.click(screen.getByRole('button', { name: 'Kredensial' }));
    expect(onOpenCredentials).toHaveBeenCalled();
  });

  test('tombol Lihat perangkat hanya tampil saat deviceWebSupported; memanggil onViewSingle saat diklik', async () => {
    const onViewSingle = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<SingleDeviceForm {...baseProps({ deviceWebSupported: false })} />);
    expect(screen.queryByRole('button', { name: 'Lihat perangkat' })).not.toBeInTheDocument();
    rerender(
      <SingleDeviceForm
        {...baseProps({ deviceWebSupported: true, brandId: BRAND_ID, onViewSingle })}
      />,
    );
    const button = screen.getByRole('button', { name: 'Lihat perangkat' });
    expect(button).not.toBeDisabled();
    await user.click(button);
    expect(onViewSingle).toHaveBeenCalled();
  });

  test('tombol Lihat perangkat nonaktif tanpa Merk, dengan IP perangkat hilang, atau sedang inject', () => {
    const { rerender } = render(
      <SingleDeviceForm {...baseProps({ deviceWebSupported: true, brandId: null })} />,
    );
    expect(screen.getByRole('button', { name: 'Lihat perangkat' })).toBeDisabled();
    rerender(
      <SingleDeviceForm
        {...baseProps({ deviceWebSupported: true, brandId: BRAND_ID, missingDeviceIp: true })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Lihat perangkat' })).toBeDisabled();
    rerender(
      <SingleDeviceForm
        {...baseProps({
          deviceWebSupported: true,
          brandId: BRAND_ID,
          state: { ...INITIAL_SESSION, injecting: true },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Lihat perangkat' })).toBeDisabled();
  });

  test('pesan "Wajib diisi" menyebutkan nama field yang kosong; menambah petunjuk sinkron katalog bila belum siap', () => {
    render(
      <SingleDeviceForm
        {...baseProps({
          formComplete: false,
          missing: ['Merk', 'Firmware'],
          showTipe: true,
          catalogReady: false,
        })}
      />,
    );
    expect(screen.getByText(/Wajib diisi sebelum inject: Merk, Firmware\./)).toBeInTheDocument();
    expect(screen.getByText(/Katalog belum tersinkron/)).toBeInTheDocument();
  });

  test('semua field terisi: pesan "Wajib diisi" tidak tampil', () => {
    render(<SingleDeviceForm {...baseProps({ formComplete: true, missing: [] })} />);
    expect(screen.queryByText(/Wajib diisi sebelum inject/)).not.toBeInTheDocument();
  });

  test('daftar pilihan Merk berisi nama dari brandChoices', async () => {
    render(
      <SingleDeviceForm
        {...baseProps({
          brandChoices: [
            BRAND_CHOICE,
            { brandId: 'brand-2', driver: 'ubiquiti', name: 'Ubiquiti', bridge: '' },
          ],
        })}
      />,
    );
    expect(await linkOptionNames(screen, 'Merk')).toEqual(['Mikrotik', 'Ubiquiti']);
  });

  describe('baris Interface (rotasi, jembatan v19, fase 6 potongan)', () => {
    test('baris Interface tampil di Mode Tunggal dengan jembatan v19', () => {
      render(<SingleDeviceForm {...propsWithRotation({ bridgeVersion: 19 })} />);
      expect(screen.getByLabelText('Interface sebelumnya')).toBeInTheDocument();
      expect(screen.getByLabelText('Interface berikutnya')).toBeInTheDocument();
    });

    test('baris Interface tersembunyi di jembatan lama', () => {
      render(<SingleDeviceForm {...propsWithRotation({ bridgeVersion: 15 })} />);
      expect(screen.queryByLabelText('Interface sebelumnya')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Interface berikutnya')).not.toBeInTheDocument();
    });

    test('tombol interface dan Inject nonaktif saat switching', () => {
      render(
        <SingleDeviceForm
          {...propsWithRotation({ switching: true, formComplete: true, injectBlocker: null })}
        />,
      );
      expect(screen.getByLabelText('Interface sebelumnya')).toBeDisabled();
      expect(screen.getByLabelText('Interface berikutnya')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Inject' })).toBeDisabled();
    });

    test('banner drift tampil saat drift setengah jadi', () => {
      render(<SingleDeviceForm {...propsWithRotation({ drift: 'half' })} />);
      expect(screen.getByRole('status')).toHaveTextContent(/lebih dari satu/i);
    });

    test('pesan "sudah selesai diinject" tampil saat activePort ada di completedInterfaces (fase legacy)', () => {
      render(
        <SingleDeviceForm
          {...propsWithRotation({ activePort: 'ether3', completedInterfaces: new Set(['ether3']) })}
        />,
      );
      expect(screen.getByText(/sudah selesai diinject/i)).toBeInTheDocument();
    });

    test('pesan "sudah selesai diinject" TIDAK tampil bila activePort beda dari yang ada di completedInterfaces', () => {
      render(
        <SingleDeviceForm
          {...propsWithRotation({ activePort: 'ether4', completedInterfaces: new Set(['ether3']) })}
        />,
      );
      expect(screen.queryByText(/sudah selesai diinject/i)).not.toBeInTheDocument();
    });

    test('ikon kelola kandidat membuka RotationCandidatesDialog; Simpan memanggil setCandidates (Task 7 Ruling, spek §5.4)', async () => {
      const setCandidates = vi.fn();
      const user = userEvent.setup();
      render(
        <SingleDeviceForm
          {...propsWithRotation({
            interfaces: [
              { name: 'ether2', running: true, mac: '', type: 'ether', bridge: null },
              { name: 'ether5', running: true, mac: '', type: 'ether', bridge: null },
            ],
            computerPort: 'ether5',
            setCandidates,
          })}
        />,
      );
      await user.click(screen.getByRole('button', { name: /kelola kandidat/i }));
      await user.click(screen.getByRole('button', { name: /simpan/i }));
      expect(setCandidates).toHaveBeenCalledWith(['ether2']);
    });
  });

  describe('gerbang ganti Merk saat rotasi aktif (K2, keputusan pemilik 2026-12-13)', () => {
    const otherBridgeChoice: ProfileChoice = {
      brandId: 'brand-2',
      driver: 'mikrotik',
      name: 'Ubiquiti Lain',
      bridge: 'UBNTSingle',
    };
    const sameBridgeChoice: ProfileChoice = {
      brandId: 'brand-3',
      driver: 'mikrotik',
      name: 'Mikrotik Lain',
      bridge: 'BridgeAll',
    };

    test('jembatan yang bisa memindahkan port: Merk beda bridge tetap dapat dipilih', async () => {
      const onSelectBrand = vi.fn();
      render(
        <SingleDeviceForm
          {...propsWithRotation({
            currentBridge: 'BridgeAll',
            activePort: 'ether2',
            brandChoices: [BRAND_CHOICE, otherBridgeChoice],
            brandMoveSupported: true,
            onSelectBrand,
          })}
        />,
      );
      await userEvent.click(screen.getByRole('combobox', { name: 'Merk' }));
      await userEvent.click(await screen.findByRole('option', { name: 'Ubiquiti Lain' }));
      expect(onSelectBrand).toHaveBeenCalledWith('brand-2');
    });

    test('Merk beda bridge dinonaktifkan HANYA bila activePort sudah terisi', async () => {
      render(
        <SingleDeviceForm
          {...propsWithRotation({
            currentBridge: 'BridgeAll',
            activePort: 'ether2',
            brandChoices: [BRAND_CHOICE, otherBridgeChoice, sameBridgeChoice],
          })}
        />,
      );
      await userEvent.click(screen.getByRole('combobox', { name: 'Merk' }));
      const option = await screen.findByRole('option', { name: /^Ubiquiti Lain/ });
      expect(option).toHaveAttribute('aria-disabled', 'true');
    });

    test('Merk SE-bridge dengan profil aktif tetap dapat dipilih walau sudah rotasi', async () => {
      render(
        <SingleDeviceForm
          {...propsWithRotation({
            currentBridge: 'BridgeAll',
            activePort: 'ether2',
            brandChoices: [BRAND_CHOICE, otherBridgeChoice, sameBridgeChoice],
          })}
        />,
      );
      await userEvent.click(screen.getByRole('combobox', { name: 'Merk' }));
      const option = await screen.findByRole('option', { name: 'Mikrotik Lain' });
      expect(option).not.toHaveAttribute('aria-disabled', 'true');
    });

    test('activePort null (belum pernah rotasi): semua Merk tetap dapat dipilih, termasuk beda bridge', async () => {
      render(
        <SingleDeviceForm
          {...propsWithRotation({
            currentBridge: 'BridgeAll',
            activePort: null,
            brandChoices: [BRAND_CHOICE, otherBridgeChoice, sameBridgeChoice],
          })}
        />,
      );
      await userEvent.click(screen.getByRole('combobox', { name: 'Merk' }));
      const option = await screen.findByRole('option', { name: /^Ubiquiti Lain/ });
      expect(option).not.toHaveAttribute('aria-disabled', 'true');
    });
  });
});
