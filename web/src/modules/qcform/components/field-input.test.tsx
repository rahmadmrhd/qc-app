import type { QcFormField } from '@shared/qc-form';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
import { QcFieldInput, type QcFieldValue } from './field-input';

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
