// Bagian murni ambil alih: keadaan catatan untuk `entryOutcome` dan isi `data` kejadian (tanpa DB).
import { describe, expect, test } from 'bun:test';
import { entryOutcome } from '@shared/serial-outcome';
import type { SerialRow } from './repo';
import { entryStateOf, takeOverData } from './take-over';

const history = { lastDate: '2026-11-12', recorded: new Set<string>() };
const state = (over: Partial<SerialRow>, activeCase = false) =>
  entryStateOf(
    { bu_id: 'bu-a', status: 'good', open_case_id: '', deleted_at: '', ...over },
    activeCase,
    history,
  );
const outcome = (over: Partial<SerialRow>, buId: string, activeCase = false) =>
  entryOutcome({ mode: 'new', buId, date: '2026-11-12' }, state(over, activeCase));

describe('entryStateOf', () => {
  test('hidup: laporan atau status di tengah alur menahan; Lolos dan Rusak tidak', () => {
    expect(state({}).openCase).toBe(false);
    expect(state({ status: 'broken' }).openCase).toBe(false);
    expect(state({ status: 'reported' }).openCase).toBe(true);
    expect(state({ open_case_id: 'c1' }).openCase).toBe(true);
  });

  test('terhapus: hanya laporan yang masih terbuka yang menahan', () => {
    const deleted = { deleted_at: '2026-11-11T00:00:00.000Z', status: 'reported' };
    expect(outcome({ ...deleted, open_case_id: 'c-tutup' }, 'bu-a')).toBe('revive');
    expect(outcome(deleted, 'bu-a', true)).toBe('refuse-case');
  });

  test('Rusak di BU lain pindah; di BU sama ditolak', () => {
    expect(outcome({ status: 'broken' }, 'bu-b')).toBe('move');
    expect(
      entryOutcome(
        { mode: 'recheck', buId: 'bu-a', date: '2026-11-12' },
        state({ status: 'broken' }),
      ),
    ).toBe('refuse-broken');
  });
});

describe('takeOverData', () => {
  const existing = { bu_id: 'bu-a', bu_code: 'A', deleted_at: '' } as SerialRow;
  test('pindah memuat bu, hidup lagi memuat restored, BU sama tanpa keduanya', () => {
    expect(takeOverData(existing, { buId: 'bu-b', buCode: 'B' })).toEqual({
      bu: { fromId: 'bu-a', fromCode: 'A', toId: 'bu-b', toCode: 'B' },
    });
    expect(takeOverData({ ...existing, deleted_at: 't' }, { buId: 'bu-a', buCode: 'A' })).toEqual({
      restored: { deletedAt: 't' },
    });
    expect(takeOverData(existing, { buId: 'bu-a', buCode: 'A' })).toEqual({});
  });
});
