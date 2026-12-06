import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { formatStamp } from '@/lib/format-stamp';
import { InjectResultCard } from './inject-result-card';

const AT = Date.UTC(2026, 11, 7, 3, 5);

test('tanpa hasil: keterangan belum ada inject', () => {
  render(<InjectResultCard result={null} info={null} />);
  expect(screen.getByText('Hasil inject')).toBeInTheDocument();
  expect(screen.getByText('Belum ada inject pada sesi ini')).toBeInTheDocument();
});

test.each([
  ['success', 'Berhasil'],
  ['failed', 'Gagal'],
  ['cancelled', 'Dibatalkan'],
] as const)('status %s tampil sebagai teks "%s" bersama pesan dan waktu', (outcome, label) => {
  render(
    <InjectResultCard result={{ outcome, at: AT, message: 'Pesan akhir inject' }} info={null} />,
  );
  expect(screen.getByText(label)).toBeInTheDocument();
  expect(screen.getByText('Pesan akhir inject')).toBeInTheDocument();
  expect(screen.getByText(formatStamp(new Date(AT).toISOString()))).toBeInTheDocument();
  expect(screen.queryByText('Belum ada inject pada sesi ini')).toBeNull();
});

test('info perangkat tampil bila ada: Model, Serial, Negara, Alamat', () => {
  render(
    <InjectResultCard
      result={{ outcome: 'success', at: AT, message: 'Selesai.' }}
      info={{ model: 'RB-2', serial: 'ABC123', country: 'id' }}
      address="192.168.1.20"
    />,
  );
  expect(screen.getByText('Model')).toBeInTheDocument();
  expect(screen.getByText('RB-2')).toBeInTheDocument();
  expect(screen.getByText('ABC123')).toBeInTheDocument();
  expect(screen.getByText('id')).toBeInTheDocument();
  expect(screen.getByText('192.168.1.20')).toBeInTheDocument();
});

test('tanpa info perangkat: tidak ada daftar rincian', () => {
  render(<InjectResultCard result={{ outcome: 'failed', at: AT, message: 'x' }} info={null} />);
  expect(screen.queryByText('Model')).toBeNull();
});

test('pesan dirender sebagai teks, bukan HTML', () => {
  render(
    <InjectResultCard
      result={{ outcome: 'failed', at: AT, message: '<b>tebal</b>' }}
      info={null}
    />,
  );
  expect(screen.getByText('<b>tebal</b>')).toBeInTheDocument();
});

test('rincian memakai salinan di hasil, bukan info langsung', () => {
  render(
    <InjectResultCard
      result={{
        outcome: 'success',
        at: AT,
        message: 'Selesai.',
        device: { model: 'RB-LAMA', serial: 'LAMA1', country: 'id', address: '10.0.0.5' },
      }}
      info={{ model: 'RB-BARU', serial: 'BARU2', country: 'us' }}
      address="10.0.0.9"
    />,
  );
  expect(screen.getByText('RB-LAMA')).toBeInTheDocument();
  expect(screen.getByText('LAMA1')).toBeInTheDocument();
  expect(screen.getByText('10.0.0.5')).toBeInTheDocument();
  expect(screen.queryByText('RB-BARU')).toBeNull();
  expect(screen.queryByText('10.0.0.9')).toBeNull();
});

test('hasil tanpa salinan: rincian jatuh ke info langsung', () => {
  render(
    <InjectResultCard
      result={{ outcome: 'failed', at: AT, message: 'x' }}
      info={{ model: 'RB-BARU', serial: 'BARU2', country: 'us' }}
      address="10.0.0.9"
    />,
  );
  expect(screen.getByText('RB-BARU')).toBeInTheDocument();
  expect(screen.getByText('10.0.0.9')).toBeInTheDocument();
});
