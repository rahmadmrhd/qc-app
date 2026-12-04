import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { MultiCredentialPanel } from './multi-credential-panel';

// Panel antrean kredensial tambahan Multi (spek 2026-11-19, keputusan pemilik 2026-12-04).

afterEach(cleanup);

describe('MultiCredentialPanel', () => {
  test('panel menyebut masa berlaku kredensial', () => {
    render(<MultiCredentialPanel count={2} onAdd={() => undefined} />);
    expect(screen.getByText(/kedaluwarsa 30 menit sejak terakhir dipakai/)).toBeInTheDocument();
    expect(screen.getByText(/Antrian kredensial: 2\./)).toBeInTheDocument();
  });
});
