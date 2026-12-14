import { SERIAL_FLOW } from '@shared/serial-flow';
import { SERIAL_ACTIONS, SERIAL_EVENT_TYPES, SERIAL_HISTORY_GROUPS } from '@shared/serials';
import { expect, test } from 'vitest';
import {
  ACTION_LABEL,
  daysSpan,
  EVENT_LABEL,
  flowRowLabel,
  HISTORY_GROUP_LABEL,
  LEG_LABEL,
  legEventLabel,
  STEP_ORDER,
} from './labels';

test('label lengkap untuk semua aksi dan jenis riwayat', () => {
  expect(Object.keys(ACTION_LABEL).sort()).toEqual([...SERIAL_ACTIONS].sort());
  for (const type of SERIAL_EVENT_TYPES) expect(EVENT_LABEL[type]).toBeTruthy();
  expect(Object.values(HISTORY_GROUP_LABEL)).toEqual([
    'Semua Riwayat',
    'Riwayat Pengecekan',
    'Riwayat Perubahan Data',
  ]);
});

test('Tempel stiker: label aksi dan kejadian, kejadian masuk kelompok Perubahan data', () => {
  expect(ACTION_LABEL.apply_stickers).toBe('Tempel stiker');
  expect(flowRowLabel({ action: 'apply_stickers' })).toBe('Tempel stiker');
  expect(EVENT_LABEL.stickers_applied).toBe('Stiker ditempel');
  expect([...SERIAL_HISTORY_GROUPS.changes]).toContain('stickers_applied');
  expect([...SERIAL_HISTORY_GROUPS.checks]).not.toContain('stickers_applied');
});

test('label kirim/terima mengikuti leg; baris lain memakai label aksi', () => {
  const labels = SERIAL_FLOW.filter((row) => row.action === 'send' || row.action === 'receive').map(
    flowRowLabel,
  );
  expect(labels).toEqual(['Kirim ke servis', 'Terima di servis', 'Terima di QC']);
  expect(flowRowLabel({ action: 'report_failure' })).toBe('Lapor rusak');
  expect(flowRowLabel({ action: 'service_diagnosis' })).toBe('Diagnosis');
  // `to_qc` dan `between` hanya untuk merender kejadian lama.
  expect(Object.keys(LEG_LABEL).sort()).toEqual(
    ['at_qc', 'at_service', 'between', 'to_qc', 'to_service'].sort(),
  );
});

test('judul kartu kirim/terima menurut leg; leg lama tetap dirender; leg tak dikenal jatuh ke label dasar', () => {
  expect(legEventLabel('send', 'to_service')).toBe('Dikirim ke servis');
  expect(legEventLabel('receive', 'at_qc')).toBe('Diterima di QC');
  expect(legEventLabel('send', 'between')).toBe('Dikirim antar lokasi');
  expect(legEventLabel('send', 'to_qc')).toBe('Dikirim balik ke QC');
  expect(legEventLabel('send', undefined)).toBe('Dikirim');
});

test('urutan tahap: tujuh tahap, tahap terakhir Lolos / Rusak', () => {
  expect(STEP_ORDER.map((step) => step.label)).toEqual([
    'Lolos',
    'Dilaporkan',
    'Di servis',
    'Diagnosis',
    'Sedang diperbaiki',
    'Menunggu cek ulang',
    'Lolos / Rusak',
  ]);
});

test('daysSpan: angka hari apa adanya, selisih negatif jadi 0', () => {
  expect(daysSpan(9)).toBe('9 hari');
  expect(daysSpan(0)).toBe('0 hari');
  expect(daysSpan(-2)).toBe('0 hari');
});

test('serialLabel menulis dua nomor unit berpasangan dan satu nomor selain itu', async () => {
  const { serialLabel, FIELD_LABEL } = await import('./labels');
  expect(serialLabel({ serial: 'A1', serial2: 'B1' })).toBe('A1 / B1');
  expect(serialLabel({ serial: 'A1' })).toBe('A1');
  expect(serialLabel({ serial: 'A1', serial2: '' })).toBe('A1');
  expect(FIELD_LABEL.serial2).toBe('Serial ke-2');
});
