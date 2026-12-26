import type { StickerDto, StickerTypeDto } from '@shared/contract';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, test } from 'vitest';
import { pickLink } from '@/test/link-field';
import type { ItemFormInput } from '../schemas';
import { StickerNeedsField } from './sticker-needs-field';

const stickers = [
  { id: 's1', name: 'Segel Kardus', alias: '', typeName: 'Segel', typeId: 't1', status: 'active' },
] as unknown as StickerDto[];
const types = [
  { id: 't1', name: 'Segel', rule: 'bu', status: 'active', systemKind: '' },
] as unknown as StickerTypeDto[];

let latest: ItemFormInput['stickerNeeds'] = [];
function Harness({ errors }: { errors?: string[] }) {
  const [value, setValue] = useState<ItemFormInput['stickerNeeds']>([]);
  latest = value;
  return (
    <StickerNeedsField
      value={value}
      onChange={setValue}
      stickers={stickers}
      types={types}
      {...(errors ? { errors } : {})}
    />
  );
}

test('tambah, pilih sasaran, beri catatan, lalu hapus', async () => {
  render(<Harness />);
  expect(screen.getByText('Belum ada stiker tanpa foto.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tambah stiker tanpa foto' }));
  await pickLink(screen, 'Jenis atau stiker', /Segel Kardus/);
  fireEvent.change(screen.getByRole('textbox', { name: 'Catatan stiker tanpa foto 1' }), {
    target: { value: 'bawah' },
  });
  expect(latest).toEqual([{ target: { kind: 'sticker', stickerId: 's1' }, note: 'bawah' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Hapus stiker tanpa foto 1' }));
  expect(latest).toEqual([]);
});

test('galat bernomor tampil pada barisnya, sisanya di bawah daftar', () => {
  render(<Harness errors={['Stiker tanpa foto 1: pilih stiker atau jenis', 'Maksimal 50']} />);
  fireEvent.click(screen.getByRole('button', { name: 'Tambah stiker tanpa foto' }));
  expect(screen.getByRole('group', { name: 'Stiker tanpa foto 1' })).toHaveTextContent(
    'pilih stiker atau jenis',
  );
  expect(screen.getByText('Maksimal 50')).toBeInTheDocument();
});
