import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { {{pascal}} } from './{{kebab}}';

test('menampilkan judul dan isi', () => {
  render(
    <{{pascal}} title="Contoh">
      <p>Isi komponen</p>
    </{{pascal}}>,
  );
  expect(screen.getByRole('region', { name: 'Contoh' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Contoh' })).toBeInTheDocument();
  expect(screen.getByText('Isi komponen')).toBeInTheDocument();
});
