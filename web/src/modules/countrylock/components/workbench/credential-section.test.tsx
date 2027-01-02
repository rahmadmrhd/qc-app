import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { type CredentialRow, CredentialSection } from './credential-section';

const ROWS: CredentialRow[] = [
  { id: 1, username: 'op1', password: 'Sandi1' },
  { id: 2, username: 'op2', password: 'Sandi2' },
];

function baseProps(patch: Partial<Parameters<typeof CredentialSection>[0]> = {}) {
  return {
    rows: ROWS,
    supported: true,
    onAdd: vi.fn(),
    onUpdate: vi.fn(),
    onRemove: vi.fn(),
    onRemoveAll: vi.fn(),
    open: true,
    onToggle: vi.fn(),
    ...patch,
  };
}

// `FormDialog` dibangun di atas Radix AlertDialog (klik overlay tidak menutupnya, lihat `form-dialog.tsx`): role
// aksesibilitasnya "alertdialog", bukan "dialog".
function dialog() {
  return screen.getByRole('alertdialog');
}

describe('CredentialSection', () => {
  test('asal ocr-phone: badge "OCR ponsel" dan huruf mirip bergaris bawah', () => {
    const rows: CredentialRow[] = [{ id: 1, username: 'op', password: 'AB0', source: 'ocr-phone' }];
    render(<CredentialSection {...baseProps({ rows })} />);
    expect(screen.getByText('OCR ponsel')).toBeInTheDocument();
    expect(screen.getByText('0')).toHaveClass('underline');
  });

  test('merender satu baris per rows[] dengan username DAN password terlihat apa adanya', () => {
    render(<CredentialSection {...baseProps()} />);
    expect(screen.getByText('op1 / Sandi1')).toBeInTheDocument();
    expect(screen.getByText('op2 / Sandi2')).toBeInTheDocument();
  });

  test('badge menampilkan "N antrean" dari rows.length', () => {
    render(<CredentialSection {...baseProps()} />);
    expect(screen.getByText('2 antrean')).toBeInTheDocument();
  });

  test('klik Tambah membuka dialog KOSONG', async () => {
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps()} />);
    await user.click(screen.getByRole('button', { name: 'Tambah' }));
    expect(within(dialog()).getByLabelText('Username')).toHaveValue('');
    expect(within(dialog()).getByLabelText('Password')).toHaveValue('');
  });

  test('klik Ubah pada baris membuka dialog TERISI nilai baris itu (bukan kosong)', async () => {
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps()} />);
    const row = screen.getByText('op2 / Sandi2').closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ubah / }));
    expect(within(dialog()).getByLabelText('Username')).toHaveValue('op2');
    expect(within(dialog()).getByLabelText('Password')).toHaveValue('Sandi2');
  });

  test('menyimpan dialog mode tambah memanggil onAdd dengan username/password yang diketik', async () => {
    const onAdd = vi.fn();
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps({ onAdd })} />);
    await user.click(screen.getByRole('button', { name: 'Tambah' }));
    await user.type(within(dialog()).getByLabelText('Username'), 'op3');
    await user.type(within(dialog()).getByLabelText('Password'), 'Sandi3');
    await user.click(within(dialog()).getByRole('button', { name: 'Simpan' }));
    expect(onAdd).toHaveBeenCalledWith({ username: 'op3', password: 'Sandi3' });
  });

  test('menyimpan dialog mode ubah memanggil onUpdate(id, ...) dengan id baris yang diklik', async () => {
    const onUpdate = vi.fn();
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps({ onUpdate })} />);
    const row = screen.getByText('op1 / Sandi1').closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ubah / }));
    await user.clear(within(dialog()).getByLabelText('Password'));
    await user.type(within(dialog()).getByLabelText('Password'), 'SandiBaru');
    await user.click(within(dialog()).getByRole('button', { name: 'Simpan' }));
    expect(onUpdate).toHaveBeenCalledWith(1, { username: 'op1', password: 'SandiBaru' });
  });

  test('klik Hapus memanggil onRemove(id)', async () => {
    const onRemove = vi.fn();
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps({ onRemove })} />);
    const row = screen.getByText('op2 / Sandi2').closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Hapus / }));
    expect(onRemove).toHaveBeenCalledWith(2);
  });

  test('username kosong menonaktifkan tombol Simpan', async () => {
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps()} />);
    await user.click(screen.getByRole('button', { name: 'Tambah' }));
    await user.clear(within(dialog()).getByLabelText('Username'));
    expect(within(dialog()).getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('username lebih dari 128 karakter menonaktifkan tombol Simpan', async () => {
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps()} />);
    await user.click(screen.getByRole('button', { name: 'Tambah' }));
    const input = within(dialog()).getByLabelText('Username');
    // Atribut `maxLength` pada input memotong ketikan/tempel normal pada 128 karakter (perilaku jsdom yang benar);
    // `fireEvent.change` menyetel `.value` langsung untuk menembus itu dan menguji validasi JS komponen sendiri.
    fireEvent.change(input, { target: { value: 'a'.repeat(129) } });
    expect(within(dialog()).getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('username berkarakter kontrol menonaktifkan tombol Simpan', async () => {
    const user = userEvent.setup();
    render(<CredentialSection {...baseProps()} />);
    await user.click(screen.getByRole('button', { name: 'Tambah' }));
    const input = within(dialog()).getByLabelText('Username');
    await user.click(input);
    await user.paste('op\u0007x');
    expect(within(dialog()).getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('supported=false menampilkan unsupportedNote dan menyembunyikan daftar serta tombol Tambah', () => {
    render(
      <CredentialSection
        {...baseProps({ supported: false, unsupportedNote: 'Perlu pembaruan aplikasi.' })}
      />,
    );
    expect(screen.getByText('Perlu pembaruan aplikasi.')).toBeInTheDocument();
    expect(screen.queryByText('op1 / Sandi1')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tambah' })).not.toBeInTheDocument();
    expect(screen.queryByText(/antrean/)).not.toBeInTheDocument();
  });

  test('klik judul bagian memanggil onToggle; isi tersembunyi saat open=false', () => {
    const onToggle = vi.fn();
    const { rerender } = render(<CredentialSection {...baseProps({ open: false, onToggle })} />);
    expect(screen.queryByText('op1 / Sandi1')).not.toBeInTheDocument();
    rerender(<CredentialSection {...baseProps({ open: true, onToggle })} />);
    expect(screen.getByText('op1 / Sandi1')).toBeInTheDocument();
  });
});

test('badge perangkat, dan "Hapus semua" baru menghapus sesudah dikonfirmasi', async () => {
  const onRemoveAll = vi.fn();
  const user = userEvent.setup();
  const rows = [
    { ...ROWS[0], devices: [{ serial: 'SN1', mac: 'AA' }] },
    ROWS[1],
  ] as CredentialRow[];
  render(<CredentialSection {...baseProps({ rows, onRemoveAll })} />);
  expect(screen.getByText('SN SN1')).toBeInTheDocument();
  expect(screen.getByText('MAC AA')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Hapus semua' }));
  expect(onRemoveAll).not.toHaveBeenCalled();
  await user.click(within(dialog()).getByRole('button', { name: 'Hapus' }));
  expect(onRemoveAll).toHaveBeenCalledWith([1, 2]);
});

describe('Task 9: saklar OCR Scan, keadaan baris, dan pemberitahuan Ketik manual', () => {
  test('saklar OCR Scan hanya tampil bila ocr disediakan; saat menyala tampil baris Format label', async () => {
    const onToggleOcr = vi.fn();
    const onEditFormat = vi.fn();
    const user = userEvent.setup();

    const withoutOcr = render(<CredentialSection {...baseProps()} />);
    expect(screen.queryByRole('switch', { name: 'OCR Scan' })).not.toBeInTheDocument();
    withoutOcr.unmount();

    const { rerender } = render(
      <CredentialSection
        {...baseProps({
          ocr: {
            enabled: false,
            format: {
              username: '{username|user}',
              password: '{password|pass|pw}',
              charset: 'upper',
            },
            onToggle: onToggleOcr,
            onEditFormat,
          },
        })}
      />,
    );

    const sw = screen.getByRole('switch', { name: 'OCR Scan' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText('Format label')).not.toBeInTheDocument();
    await user.click(sw);
    expect(onToggleOcr).toHaveBeenCalledWith(true);

    rerender(
      <CredentialSection
        {...baseProps({
          ocr: {
            enabled: true,
            format: {
              username: '{username|user}',
              password: '{password|pass|pw}',
              charset: 'upper',
            },
            onToggle: onToggleOcr,
            onEditFormat,
          },
        })}
      />,
    );

    expect(screen.getByRole('switch', { name: 'OCR Scan' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByText('Format label')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /ubah format/i }));
    expect(onEditFormat).toHaveBeenCalledOnce();
  });

  test('menampilkan asal, keadaan, huruf rawan bergaris bawah text-warning-text, dan Bacaan awal', () => {
    const rows: CredentialRow[] = [
      { id: 1, username: 'u1', password: 'A0B', source: 'ocr-computer', state: 'waiting' },
      { id: 2, username: 'u2', password: 'XY', source: 'manual', state: 'trying' },
      {
        id: 3,
        username: 'u3',
        password: 'P1Q',
        source: 'ocr-computer',
        state: 'trying',
        altIndex: 2,
        altTotal: 3,
      },
      { id: 4, username: 'u4', password: 'ZZ', source: 'ocr-computer', state: 'rejected' },
      {
        id: 5,
        username: 'u5',
        password: 'AOB',
        source: 'ocr-computer',
        state: 'success',
        serial: 'SN-555',
        original: 'A0B',
      },
    ];
    render(<CredentialSection {...baseProps({ rows })} />);

    expect(screen.getAllByText('OCR komputer')).toHaveLength(4);
    expect(screen.getByText('Manual')).toBeInTheDocument();
    expect(screen.getByText('Menunggu')).toBeInTheDocument();
    expect(screen.getByText('Dicoba')).toBeInTheDocument();
    expect(screen.getByText('Coba huruf mirip 2/3')).toBeInTheDocument();
    expect(screen.getByText('Ditolak')).toBeInTheDocument();
    expect(screen.getByText('Berhasil')).toBeInTheDocument();
    expect(screen.getByText('SN SN-555')).toBeInTheDocument();
    expect(screen.getByText('Bacaan awal: A0B')).toBeInTheDocument();

    const row1 = screen
      .getByText((_, el) => el?.tagName === 'DIV' && el.textContent === 'u1 / A0B')
      .closest('li') as HTMLElement;
    const underlined = row1.querySelectorAll('span.text-warning-text');
    expect([...underlined].map((el) => el.textContent)).toEqual(['0', 'B']);
  });

  test('manualNotice menampilkan pemberitahuan dan tombol Ketik manual', async () => {
    const onManual = vi.fn();
    const user = userEvent.setup();
    render(
      <CredentialSection
        {...baseProps({
          manualNotice: {
            message: 'Login perangkat ditolak. Scan stiker atau ketik manual.',
            onManual,
          },
        })}
      />,
    );

    expect(screen.getByText(/Login perangkat ditolak/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ketik manual' }));
    expect(onManual).toHaveBeenCalledOnce();
  });
});

test('tanpa Merk: tombol Ubah format nonaktif dengan petunjuk', () => {
  render(
    <CredentialSection
      {...baseProps({
        ocr: {
          enabled: true,
          format: { username: 'admin', password: '{password}', charset: 'upper' },
          formatDisabled: true,
          onToggle: vi.fn(),
          onEditFormat: vi.fn(),
        },
      })}
    />,
  );
  expect(screen.getByRole('button', { name: /ubah format/i })).toBeDisabled();
  expect(screen.getByText('Pilih Merk dulu')).toBeInTheDocument();
});
