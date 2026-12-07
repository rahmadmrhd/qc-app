import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import type { InjectLastResult } from '../../use-country-lock';
import { ResultPanel } from './result-panel';

test('tidak ada role="dialog" (bukan dialog modal lagi — menggantikan InjectProgressDialog)', () => {
  render(
    <ResultPanel
      mode="single"
      progress={{ stage: 'connecting', message: '' }}
      last={null}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('stage verifying menampilkan tahap "Simpan ke SN · Verifikasi" sebagai tahap AKTIF, bukan sudah selesai', () => {
  render(
    <ResultPanel
      mode="single"
      progress={{
        stage: 'verifying',
        message: '',
        info: { model: 'M', serial: 'S', country: 'ID' },
      }}
      last={null}
      onCancel={vi.fn()}
    />,
  );
  const step = screen.getByText('Simpan ke SN · Verifikasi').closest('li');
  expect(step).toHaveAttribute('aria-current', 'step');
});

test('stage connecting menandai tahap "Simpan ke SN · Verifikasi" sebagai belum tercapai (pending), bukan aktif/selesai', () => {
  render(
    <ResultPanel
      mode="single"
      progress={{ stage: 'connecting', message: '' }}
      last={null}
      onCancel={vi.fn()}
    />,
  );
  const verifyStep = screen.getByText('Simpan ke SN · Verifikasi').closest('li');
  expect(verifyStep).not.toHaveAttribute('aria-current');
  const connectStep = screen.getByText('Terhubung').closest('li');
  expect(connectStep).toHaveAttribute('aria-current', 'step');
});

test('hasil sukses menampilkan Model/Serial/Negara/Alamat dari last.device', () => {
  const last: InjectLastResult = {
    outcome: 'success',
    at: Date.now(),
    message: 'Inject selesai.',
    device: { model: 'UniFi AP', serial: 'SN999', country: 'ID', address: '192.168.1.1' },
  };
  render(<ResultPanel mode="single" progress={null} last={last} onCancel={vi.fn()} />);
  expect(screen.getByText('UniFi AP')).toBeInTheDocument();
  expect(screen.getByText('SN999')).toBeInTheDocument();
  expect(screen.getByText('ID')).toBeInTheDocument();
  expect(screen.getByText('192.168.1.1')).toBeInTheDocument();
  expect(screen.getByText('Inject selesai.')).toBeInTheDocument();
});

test('hasil failed dengan last.info TERISI menampilkan pesan DAN keterangan "perlu dicek ulang"', () => {
  const last: InjectLastResult = {
    outcome: 'failed',
    at: Date.now(),
    message: 'Koneksi putus saat verifikasi.',
    info: { model: 'M', serial: 'SN1', country: 'ID' },
  };
  render(<ResultPanel mode="single" progress={null} last={last} onCancel={vi.fn()} />);
  expect(screen.getByText('Koneksi putus saat verifikasi.')).toBeInTheDocument();
  expect(screen.getByText(/Serial sudah tercatat, perlu dicek ulang/i)).toBeInTheDocument();
});

test('hasil failed TANPA last.info hanya menampilkan pesan gagal biasa', () => {
  const last: InjectLastResult = {
    outcome: 'failed',
    at: Date.now(),
    message: 'Kredensial ditolak.',
  };
  render(<ResultPanel mode="single" progress={null} last={last} onCancel={vi.fn()} />);
  expect(screen.getByText('Kredensial ditolak.')).toBeInTheDocument();
  expect(screen.queryByText(/perlu dicek ulang/i)).toBeNull();
});

test('selama berjalan (progress terisi): tombol Batalkan memanggil onCancel', async () => {
  const onCancel = vi.fn();
  render(
    <ResultPanel
      mode="single"
      progress={{ stage: 'running', message: '' }}
      last={null}
      onCancel={onCancel}
    />,
  );
  const button = screen.getByRole('button', { name: /batalkan/i });
  button.click();
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('belum pernah inject: pesan bawaan, tanpa tombol Batalkan', () => {
  render(<ResultPanel mode="single" progress={null} last={null} onCancel={vi.fn()} />);
  expect(screen.getByText('Belum ada inject pada sesi ini.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /batalkan/i })).toBeNull();
});

test('mode multi: counts dirender sebagai ringkasan berlabel', () => {
  render(
    <ResultPanel
      mode="multi"
      progress={null}
      last={null}
      counts={{ waiting: 1, queued: 2, injecting: 3, success: 4, failed: 5, active: 9 }}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText('Menunggu')).toBeInTheDocument();
  expect(screen.getByText('4')).toBeInTheDocument();
  expect(screen.getByText('5')).toBeInTheDocument();
});

test('message opsional ditampilkan bila diberikan', () => {
  render(
    <ResultPanel
      mode="multi"
      progress={null}
      last={null}
      message="Batch berhenti."
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText('Batch berhenti.')).toBeInTheDocument();
});
