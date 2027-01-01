// Pratinjau halaman impor (spek 2027-01-01 §4 butir 8): keputusan yang sama dengan Simpan (`entryOutcome`), tanpa menulis.
import type { Env } from '@server/core/env';
import { nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import type { ApiInput, ApiOutput } from '@shared/contract';
import { wibDateIso } from '@shared/postel';
import { type EntryState, entryOutcome, nextEntryState } from '@shared/serial-outcome';
import { canWriteBu } from './access';
import { loadSerialRowByNumber } from './repo';
import { numbersSignature, validationError } from './service';
import { loadEntry } from './take-over';

interface Unit {
  state: EntryState | null;
  buCode: string;
  /** Himpunan nomor baris yang sudah menulis unit ini (`unitWrittenViaOtherNumber` di Simpan). */
  written?: ReadonlySet<string>;
}

/**
 * Keadaan diteruskan antar baris (serial yang muncul beberapa kali dalam satu kiriman), tidak antar kiriman 200 baris.
 * Aturan Item (terlihat, pair, Barang Masuk, wajib foto) baru dinilai saat Simpan.
 */
export async function previewSerialImport(
  env: Env,
  user: UserContext,
  input: ApiInput<'serials.importPreview'>,
): Promise<ApiOutput<'serials.importPreview'>> {
  if (!canWriteBu(user, input.buId))
    throw appError('FORBIDDEN', 'Anda tidak berhak menulis di BU ini');
  const today = wibDateIso(nowOf(env));
  if (input.rows.some((row) => row.testDate > today)) {
    throw validationError('rows', 'Tanggal tidak boleh di masa depan');
  }
  const target = await env.DB.prepare(
    `SELECT code FROM business_units WHERE ${liveWhere()} AND id = ? AND status = 'active'`,
  )
    .bind(input.buId)
    .first<{ code: string }>();
  if (!target) throw validationError('buId', 'BU tidak ditemukan atau tidak aktif');
  const units = new Map<string, Unit>();
  const rows: ApiOutput<'serials.importPreview'>['rows'] = [];
  // shortcut: beberapa kueri per serial (maks. 200 baris), baca sekaligus bila pratinjau terasa lambat.
  for (const row of input.rows) {
    const numbers = row.serial2 === undefined ? [row.serial] : [row.serial, row.serial2];
    let unit = numbers.map((n) => units.get(n)).find(Boolean);
    const known = [...numbers];
    if (!unit) {
      // Aturan cari yang sama dengan Simpan: nomor pertama dulu; nomor kedua milik unit lain = ditolak.
      const first = await loadSerialRowByNumber(env.DB, row.serial);
      const second =
        row.serial2 === undefined ? null : await loadSerialRowByNumber(env.DB, row.serial2);
      if (second && second.id.trim() !== first?.id.trim()) {
        rows.push({ outcome: 'refuse-recorded' });
        continue;
      }
      const entry = await loadEntry(env, first ? [first.serial] : numbers);
      unit = { state: entry.state, buCode: entry.row?.bu_code.trim() ?? '' };
      if (entry.row) known.push(entry.row.serial, entry.row.serial2);
    }
    const signature = numbersSignature(row);
    if (unit.written && !unit.written.has(signature)) {
      rows.push({ outcome: 'skip' });
      continue;
    }
    const at = { buId: input.buId, date: row.testDate };
    const outcome = entryOutcome({ mode: 'import', ...at }, unit.state);
    const showsBu = outcome === 'move' || outcome === 'choose' || outcome === 'history';
    rows.push({ outcome, ...(showsBu ? { currentBuCode: unit.buCode } : {}) });
    const next = {
      state: nextEntryState(unit.state, outcome, at),
      buCode:
        outcome === 'create' || outcome === 'revive' || outcome === 'move'
          ? target.code.trim()
          : unit.buCode,
      written: ['create', 'revive', 'recheck', 'move', 'history'].includes(outcome)
        ? new Set([...(unit.written ?? []), signature])
        : unit.written,
    };
    for (const number of known) {
      if (number !== '') units.set(number, next);
    }
  }
  return { rows };
}
