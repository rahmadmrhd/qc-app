import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
import type { ColumnRole } from '../lib/column-guess';
import type { ParsedSheet } from '../lib/read-sheet';
import { ImportColumnsStep } from './import-columns-step';

const isDesktopMock = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/hooks/use-is-desktop', () => ({ useIsDesktop: isDesktopMock }));

const sampleSheet: ParsedSheet = {
  sheetName: 'MacIDReport',
  header: ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'CUSTOMER'],
  rows: [
    ['BP26060403945', 'RD-5G30-LW', 'CZ2607901218', 'DWP'],
    ['BP26060403915', 'RD-5G30-LW', 'CZ2607901212', 'DWP'],
    ['BP26060403951', 'U-PoE-EU', 'CZ2607901213', 'DWP'],
    ['BP26060403873', 'U-PoE-EU', 'CZ2607901219', 'DWP'],
    ['BP26060403909', 'U-PoE+-EU', 'CZ2607901209', 'DWP'],
    ['BP26060403999', 'U-PoE+-EU', 'CZ2607901299', 'DWP'],
  ],
};

function Harness({
  initialRoles,
  onNext = vi.fn(),
}: {
  initialRoles: ColumnRole[];
  onNext?: () => void;
}) {
  const [roles, setRoles] = useState<ColumnRole[]>(initialRoles);
  return (
    <ImportColumnsStep
      fileName="BK91608.xls"
      sheet={sampleSheet}
      roles={roles}
      onRolesChange={setRoles}
      onNext={onNext}
    />
  );
}

beforeEach(() => {
  isDesktopMock.mockReturnValue(true);
});

describe('ImportColumnsStep', () => {
  test('menampilkan pratinjau 5 baris pertama dan ringkasan jumlah baris, tanpa elemen select bawaan', () => {
    const { container } = render(<Harness initialRoles={['serial', 'sku', 'carton', 'ignore']} />);

    expect(container.querySelector('select')).toBeNull();
    // 5 baris pertama tampil, baris ke-6 tidak tampil di pratinjau.
    expect(screen.getByText('BP26060403945')).toBeInTheDocument();
    expect(screen.getByText('BP26060403909')).toBeInTheDocument();
    expect(screen.queryByText('BP26060403999')).toBeNull();

    // Ringkasan menampilkan 6 baris dibaca dan 3 SKU unik.
    expect(screen.getByText(/6 baris dibaca/i)).toBeInTheDocument();
    expect(screen.getByText(/3 SKU/i)).toBeInTheDocument();
  });

  test('Carton ID opsional: Lanjut aktif tanpa Carton ID, dan nonaktif sampai Serial dan SKU dipilih', async () => {
    const onNext = vi.fn();
    render(<Harness initialRoles={['serial', 'ignore', 'ignore', 'ignore']} onNext={onNext} />);

    const nextBtn = screen.getByRole('button', { name: 'Lanjut' });
    expect(nextBtn).toBeDisabled();
    expect(screen.getByText(/Pilih kolom Tipe \(SKU\)/i)).toBeInTheDocument();

    await pickSelect(screen, 'Peran kolom SKU_NO', 'Tipe (SKU)');

    expect(nextBtn).toBeEnabled();
    await userEvent.click(nextBtn);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  test('di ponsel merender kartu per kolom', () => {
    isDesktopMock.mockReturnValue(false);
    const { container } = render(<Harness initialRoles={['serial', 'sku', 'carton', 'ignore']} />);

    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelectorAll('[data-slot="column-card"]')).toHaveLength(4);
    expect(screen.getByRole('combobox', { name: 'Kolom MAC_ID' })).toBeInTheDocument();
  });

  test('menolak file dengan ekstensi tidak didukung saat dipilih lewat FilePicker', async () => {
    const onFilePick = vi.fn();
    render(
      <ImportColumnsStep sheet={null} roles={[]} onFilePick={onFilePick} onRolesChange={vi.fn()} />,
    );

    const input = screen.getByTestId('file-picker-input');
    const badFile = new File(['abc'], 'foto.png', { type: 'image/png' });
    await userEvent.upload(input, badFile);

    expect(onFilePick).not.toHaveBeenCalled();
    expect(screen.getByText(/Format file tidak didukung/i)).toBeInTheDocument();
  });

  test('menampilkan peringatan (tanpa memblokir Lanjut) bila kolom aktif memuat angka >= 1e15, maksimal 3 contoh sel, dan tidak memperingatkan bila diabaikan', async () => {
    const big18 = 123456789012345680;
    const sheetWithBigNum: ParsedSheet = {
      sheetName: 'Sheet1',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'BIG_COL'],
      rows: [
        ['BP26060403945', 'RD-5G30-LW', 'CZ2607901218', '123456789012345680'],
        ['BP26060403946', 'RD-5G30-LW', 'CZ2607901219', '123456789012345680'],
        ['BP26060403947', 'RD-5G30-LW', 'CZ2607901220', '123456789012345680'],
        ['BP26060403948', 'RD-5G30-LW', 'CZ2607901221', '123456789012345680'],
      ],
      rowExcelNumbers: [2, 3, 4, 5],
      numericMeta: [
        [undefined, undefined, undefined, { v: big18, w: '1.23457E+17', z: 'General' }],
        [undefined, undefined, undefined, { v: big18, w: '1.23457E+17', z: 'General' }],
        [undefined, undefined, undefined, { v: big18, w: '1.23457E+17', z: 'General' }],
        [undefined, undefined, undefined, { v: big18, w: '1.23457E+17', z: 'General' }],
      ],
    };

    function BigNumHarness() {
      const [roles, setRoles] = useState<ColumnRole[]>(['serial', 'sku', 'carton', 'ignore']);
      return (
        <ImportColumnsStep
          fileName="big.xlsx"
          sheet={sheetWithBigNum}
          roles={roles}
          onRolesChange={setRoles}
          onNext={vi.fn()}
        />
      );
    }

    render(<BigNumHarness />);
    const nextBtn = screen.getByRole('button', { name: 'Lanjut' });
    expect(nextBtn).toBeEnabled();
    expect(screen.queryByText('Periksa nilai angka panjang')).toBeNull();

    // Pilih sebagai Carton ID: muncul Alert warning (4 sel, 3 contoh + 1 sel lain) dan Lanjut TETAP aktif.
    await pickSelect(screen, 'Peran kolom BIG_COL', 'Carton ID');
    expect(nextBtn).toBeEnabled();
    expect(screen.getByText('Periksa nilai angka panjang')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Ada 4 sel angka panjang di kolom BIG_COL.*Kolom "BIG_COL" baris 2 \(D2: 123456789012345680\).*baris 3 \(D3: 123456789012345680\).*baris 4 \(D4: 123456789012345680\), dan 1 sel lain/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/baris 5 \(D5/)).toBeNull();

    // Kembalikan ke Abaikan: peringatan hilang.
    await pickSelect(screen, 'Peran kolom CARTON_ID', 'Carton ID');
    expect(nextBtn).toBeEnabled();
    expect(screen.queryByText('Periksa nilai angka panjang')).toBeNull();
  });

  test('pemilihan 3 contoh di Langkah 1 mencakup kolom berbeda secara round-robin', () => {
    const multiColSheet: ParsedSheet = {
      sheetName: 'Sheet1',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
      rows: [
        ['7.88112E+11', 'U-PoE', '1,24097E+11'],
        ['7.88113E+11', 'U-PoE', '1,24098E+11'],
        ['7.88114E+11', 'U-PoE', 'CTN-3'],
      ],
      rowExcelNumbers: [2, 3, 4],
    };

    render(
      <ImportColumnsStep
        fileName="sci.csv"
        sheet={multiColSheet}
        roles={['serial', 'sku', 'carton']}
        onRolesChange={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.getByText('Periksa nilai notasi ilmiah')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Ada 5 sel berbentuk notasi ilmiah di kolom MAC_ID, CARTON_ID.*Kolom "MAC_ID" baris 2 \(A2: 7\.88112E\+11\), Kolom "CARTON_ID" baris 2 \(C2: 1,24097E\+11\), Kolom "MAC_ID" baris 3 \(A3: 7\.88113E\+11\), dan 2 sel lain/,
      ),
    ).toBeInTheDocument();
  });

  test('pratinjau tabel (desktop) dan kartu (ponsel) mempertahankan SKU "5.0" tetapi membuang ".0" bila peran Serial/Carton', async () => {
    const decimalSheet: ParsedSheet = {
      sheetName: 'Sheet1',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
      rows: [['788123456780.00', '5.0', 'CTN-1']],
      rowExcelNumbers: [2],
      numericMeta: [
        [
          { v: 788123456780, w: '788123456780.00', z: '0.00' },
          { v: 5, w: '5.0', z: '0.0' },
          undefined,
        ],
      ],
    };

    function DecimalHarness() {
      const [roles, setRoles] = useState<ColumnRole[]>(['serial', 'sku', 'carton']);
      return (
        <ImportColumnsStep
          fileName="dec.xlsx"
          sheet={decimalSheet}
          roles={roles}
          onRolesChange={setRoles}
          onNext={vi.fn()}
        />
      );
    }

    // Desktop (tabel): Serial membuang '.00', SKU mempertahankan '5.0'.
    const desktopView = render(<DecimalHarness />);
    expect(screen.getByText('788123456780')).toBeInTheDocument();
    expect(screen.getByText('5.0')).toBeInTheDocument();

    // Ubah peran kolom SKU_NO menjadi Carton ID -> '.0' langsung dibuang menjadi '5'.
    await pickSelect(screen, 'Peran kolom SKU_NO', 'Carton ID');
    expect(screen.queryByText('5.0')).toBeNull();
    expect(screen.getByText('5')).toBeInTheDocument();
    desktopView.unmount();

    // Ponsel (kartu): SKU tetap '5.0', Serial membuang '.00'; ganti ke Carton -> '5'.
    isDesktopMock.mockReturnValue(false);
    render(<DecimalHarness />);
    expect(screen.getByText('788123456780')).toBeInTheDocument();
    expect(screen.getByText('5.0')).toBeInTheDocument();

    await pickSelect(screen, 'Kolom SKU_NO', 'Carton ID');
    expect(screen.queryByText('5.0')).toBeNull();
    expect(screen.getByText('5')).toBeInTheDocument();
  });

  test('toggle "Baris pertama adalah header" memanggil callback dan daftar masalah terbuka dari badge', async () => {
    const onHasHeaderChange = vi.fn();
    const sheet: ParsedSheet = {
      sheetName: 'S',
      header: ['Kolom A', 'Kolom B'],
      rows: [
        ['AA0000000001', 'U-A'],
        ['AA0000000001', 'U-A'],
        ['AA0000000002', ''],
      ],
      rowExcelNumbers: [1, 2, 3],
    };
    render(
      <ImportColumnsStep
        sheet={sheet}
        roles={['serial', 'sku']}
        hasHeader={false}
        onHasHeaderChange={onHasHeaderChange}
        onRolesChange={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'Baris pertama adalah header' }));
    expect(onHasHeaderChange).toHaveBeenCalledWith(true);

    await userEvent.click(screen.getByRole('button', { name: 'Lihat 1 serial ganda' }));
    expect(await screen.findByText('Serial ganda, sudah ada di baris 1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });
});
