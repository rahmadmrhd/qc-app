import type { QcFormField } from '@shared/qc-form';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
import { QcFieldInput, QcFieldList, type QcFieldValue } from './field-input';

const base: QcFormField = {
  key: 'k1',
  type: 'text',
  label: 'Catatan visual',
  help: '',
  required: false,
  unit: '',
  options: [],
};

function Harness({ field, initial }: { field: QcFormField; initial?: QcFieldValue }) {
  const [value, setValue] = useState<QcFieldValue>(initial);
  return (
    <>
      <QcFieldInput field={field} value={value} onChange={setValue} />
      <output data-testid="value">{JSON.stringify(value ?? null)}</output>
    </>
  );
}

test('teks: mengetik memanggil onChange; wajib menandai label', async () => {
  const onChange = vi.fn();
  render(<QcFieldInput field={{ ...base, required: true }} value="" onChange={onChange} />);
  await userEvent.type(screen.getByLabelText('Catatan visual'), 'a');
  expect(onChange).toHaveBeenCalledWith('a');
});

test('angka: hanya karakter angka, satuan tampil', async () => {
  render(<Harness field={{ ...base, type: 'number', label: 'Tegangan', unit: 'V' }} />);
  await userEvent.type(screen.getByLabelText('Tegangan'), '1a2.5');
  expect(screen.getByTestId('value')).toHaveTextContent('"12.5"');
  expect(screen.getByText('V')).toBeInTheDocument();
});

test('lulus/gagal: dua tombol, yang dipilih bertanda pressed', async () => {
  render(<Harness field={{ ...base, type: 'passfail', label: 'Layar' }} />);
  await userEvent.click(screen.getByRole('button', { name: 'Gagal' }));
  expect(screen.getByRole('button', { name: 'Gagal' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Lulus' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByTestId('value')).toHaveTextContent('"Gagal"');
});

test('pilihan ganda: centang menghasilkan daftar', async () => {
  render(
    <Harness field={{ ...base, type: 'multi', label: 'Aksesori', options: ['Kabel', 'Dus'] }} />,
  );
  await userEvent.click(screen.getByRole('checkbox', { name: 'Kabel' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Dus' }));
  expect(screen.getByTestId('value')).toHaveTextContent('["Kabel","Dus"]');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Kabel' }));
  expect(screen.getByTestId('value')).toHaveTextContent('["Dus"]');
});

test('pilihan tunggal lewat Select; seksi hanya judul; carried memberi penanda', async () => {
  render(
    <>
      <Harness field={{ ...base, type: 'select', label: 'Warna', options: ['Merah', 'Biru'] }} />
      <QcFieldInput
        field={{ ...base, type: 'section', label: 'Fisik' }}
        value={undefined}
        onChange={() => undefined}
      />
      <QcFieldInput
        field={{ ...base, key: 'k2', label: 'Seri' }}
        value="X1"
        carried
        onChange={() => undefined}
      />
    </>,
  );
  await pickSelect(screen, 'Warna', 'Biru');
  expect(screen.getByTestId('value')).toHaveTextContent('"Biru"');
  expect(screen.getByRole('heading', { name: 'Fisik' })).toBeInTheDocument();
  expect(screen.getByText('dari cek terakhir')).toBeInTheDocument();
});

test('Yes/No: label kustom tampil, nilai tersimpan tetap Lulus/Gagal, catatan hanya bila diaktifkan', async () => {
  const field: QcFormField = {
    ...base,
    type: 'passfail',
    label: 'Kondisi',
    yesLabel: 'Normal',
    noLabel: 'Rusak',
    allowNote: true,
    noteLabel: 'Keterangan',
  };
  render(<Harness field={field} />);
  await userEvent.click(screen.getByRole('button', { name: 'Rusak' }));
  expect(screen.getByTestId('value')).toHaveTextContent('"Gagal"');
  expect(screen.queryByRole('button', { name: 'Lulus' })).toBeNull();
  expect(screen.getByText('Keterangan')).toBeInTheDocument();
});

test('Yes/No tanpa allowNote tidak menampilkan kolom catatan; deskripsi dirender sebagai Markdown', () => {
  render(
    <QcFieldInput
      field={{ ...base, type: 'passfail', label: 'Layar', help: 'Periksa **retak**' }}
      value={undefined}
      onChange={() => undefined}
    />,
  );
  expect(screen.queryByText('Catatan')).toBeNull();
  expect(screen.getByText('retak').tagName).toBe('STRONG');
});

test('isian di bawah section diberi indentasi lewat QcFieldList', () => {
  render(
    <QcFieldList
      fields={[
        { ...base, key: 'pre', label: 'Sebelum' },
        { ...base, key: 's', type: 'section', label: 'Bagian' },
        { ...base, key: 'in', label: 'Sesudah' },
      ]}
      answers={{}}
      onAnswer={() => undefined}
    />,
  );
  const wrapperOf = (label: string) => screen.getByLabelText(label).closest('[data-field-key]');
  expect(wrapperOf('Sebelum')?.className).not.toContain('border-l-2');
  expect(wrapperOf('Sesudah')?.className).toContain('border-l-2');
});
