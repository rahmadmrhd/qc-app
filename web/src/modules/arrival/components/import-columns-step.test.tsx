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

  test('tombol Lanjut nonaktif sampai Serial, Tipe (SKU), dan Carton ID dipilih lewat Select kit', async () => {
    const onNext = vi.fn();
    render(<Harness initialRoles={['serial', 'sku', 'ignore', 'ignore']} onNext={onNext} />);

    const nextBtn = screen.getByRole('button', { name: 'Lanjut' });
    expect(nextBtn).toBeDisabled();
    expect(screen.getByText(/Pilih kolom Carton ID/i)).toBeInTheDocument();

    await pickSelect(screen, 'Peran kolom CARTON_ID', 'Carton ID');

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
        /Ada 4 nilai angka panjang.*Kolom "BIG_COL" baris 2 \(D2\).*baris 3 \(D3\).*baris 4 \(D4\), dan 1 sel lain/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/baris 5 \(D5\)/)).toBeNull();

    // Kembalikan ke Abaikan: peringatan hilang.
    await pickSelect(screen, 'Peran kolom CARTON_ID', 'Carton ID');
    expect(nextBtn).toBeEnabled();
    expect(screen.queryByText('Periksa nilai angka panjang')).toBeNull();
  });
});
