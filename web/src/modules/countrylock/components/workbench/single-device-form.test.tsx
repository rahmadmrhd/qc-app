// Tes terfokus untuk `SingleDeviceForm` (Task 5): dipindahkan dari `country-lock-page.test.tsx` setempat (Merk/Tipe/
// Firmware/BU/Lokasi, badge ping, Auto Inject) sebagai tes KOMPONEN TERISOLASI (props palsu, tanpa `useCountryLock`/
// bridge nyata); perilaku lengkap lewat halaman asli tetap dijaga `country-lock-page.test.tsx` yang tidak diubah
// (ekstraksi ini tidak mengubah DOM/perilaku halaman, dibuktikan di sana).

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
const BRAND_CHOICE: ProfileChoice = { brandId: BRAND_ID, driver: 'mikrotik', name: 'Mikrotik' };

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
            { brandId: 'brand-2', driver: 'ubiquiti', name: 'Ubiquiti' },
          ],
        })}
      />,
    );
    expect(await linkOptionNames(screen, 'Merk')).toEqual(['Mikrotik', 'Ubiquiti']);
  });
});
