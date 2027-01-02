import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createFakeBridge, type FakeOverrides } from '../../fake-bridge';
import { fakeOcrServer } from '../../test-ocr-server';
import { pageWithRuntime } from '../test-page';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('qc.countrylock.ocr', JSON.stringify({ enabled: true, source: 'computer' }));
});
afterEach(() => vi.unstubAllGlobals());

function setup(overrides: FakeOverrides = {}, canLink = true) {
  const server = fakeOcrServer();
  render(pageWithRuntime(createFakeBridge(overrides), { canLink, signedIn: canLink }));
  return server;
}

describe('sumber Ponsel di halaman Country Lock', () => {
  test('ponsel membuka kamera: kamera komputer hilang, status dan QR tampil', async () => {
    const server = setup();
    expect(await screen.findByText('Kamera OCR')).toBeInTheDocument();
    await waitFor(() => expect(server.streams).toHaveLength(1));
    expect(screen.queryByText('Belum ada ponsel')).not.toBeInTheDocument();
    server.stream().send('command', { id: 'k', type: 'camera', open: true });
    expect(await screen.findByText('Belum ada ponsel')).toBeInTheDocument();
    expect(screen.queryByText('Kamera OCR')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Kode QR' }));
    const qr = await screen.findByRole('img', { name: 'Kode QR sambungan ponsel' });
    expect(qr.getAttribute('data-url')).toBe(
      `https://qc.rhd.my.id/ocr-scan?code=${'k'.repeat(43)}`,
    );
    server.stream().send('phone-joined', { sameAccount: true });
    expect(await screen.findByText('Ponsel terhubung')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Ponsel pengganti: tanpa `phone-left`, status membaca direset dan dialog QR tertutup lagi.
    server.stream().send('command', { id: 'k2', type: 'camera', open: true });
    await screen.findByText('Ponsel terhubung, sedang membaca');
    await userEvent.click(screen.getByRole('button', { name: 'Kode QR' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    server.stream().send('phone-joined', { sameAccount: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Ponsel terhubung')).toBeInTheDocument();
  });

  test('jembatan 32: tanpa pilihan sumber dan tanpa aliran', async () => {
    const server = setup({ version: 32 });
    expect(await screen.findByText('Kamera OCR')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ponsel' })).not.toBeInTheDocument();
    expect(server.streams).toHaveLength(0);
  });

  test('belum masuk: Ponsel nonaktif beralasan, pilihan tersimpan diabaikan', async () => {
    localStorage.setItem('qc.countrylock.ocr', JSON.stringify({ enabled: true, source: 'phone' }));
    const server = setup({}, false);
    expect(await screen.findByText('Kamera OCR')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ponsel' })).toBeDisabled();
    expect(screen.getByText('Masuk dulu untuk memakai ponsel.')).toBeInTheDocument();
    expect(server.streams).toHaveLength(0);
  });
});
