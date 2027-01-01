import { isGuardFailure } from '@server/core/cas';
import { DbError, type DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { isAppError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { baseIndexName } from '@server/core/index-names';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { arrivalMismatchMessage } from '@shared/arrival';
import type {
  SaveSerialBatchInput,
  SerialChangeDto,
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialLookupManyInput,
  SerialLookupManyOutput,
  SerialRowInput,
  SerialRowResult,
} from '@shared/contract';
import { entryOutcome } from '@shared/serial-outcome';
import {
  normalizeSerial,
  publicActorName,
  SERIAL_ALREADY_RECORDED_MESSAGE,
  SERIAL_STATUS_LABELS,
  SERIAL_STATUSES,
  type SerialStatus,
  serialProblem,
  serialsOf,
} from '@shared/serials';
import { canWriteBu, readableBuIds, writableBuIds } from './access';
import { stickerRaise } from './act';
import { currentBuRowStmt } from './bu-history';
import { injectEventData } from './inject-at';
import { loadStampItemInfo, planProofAttach } from './proof/attach';
import { qcResultStmts, resolveQcResult } from './qc-result';
import { loadActiveQcFormsByItemIds, loadLatestQcResultSeeds } from './qc-result-read';
import { type SerialActor, savedByData } from './recorder';
import {
  insertNextEventStmt,
  insertSerialNumberStmt,
  itemLabelOf,
  loadSerialRow,
  loadSerialRowByNumber,
  pairItemGuardStmt,
  SERIAL_PICK_ORDER_SQL,
  type SerialColumn,
  type SerialRow,
  updateSerialStmt,
} from './repo';
import {
  LOCATION_MESSAGE,
  nextStamp,
  PAIR_REQUIRED_MESSAGE,
  QC_FAIL_REPORT_REQUIRED_MESSAGE,
  type SerialLookupMemo,
  STICKER_MESSAGE,
} from './service';
import { loadEntry, takeOverData, takeOverStatements } from './take-over';

/**
 * Mencatat serial yang SUDAH ADA lewat Catat = cek ulang lolos pada catatan itu (keputusan pemilik 2026-11-18; spek serial
 * unik se-sistem §5.1). Sejak 2026-12-26 (spek revisi UI §8) nilai baris MENIMPA data tersimpan: Item, BU, lokasi, tanggal
 * uji, Sample, dan catatan (catatan kosong tidak menghapus yang tersimpan); `note` juga menjadi pesan kejadian, dan stiker
 * yang dicentang ditempel sebanyak jumlahnya. Item yang tidak diganti tidak disyaratkan aktif/terlihat; Item pengganti harus
 * hidup, aktif, tertaut ke BU baris, lolos gerbang Barang Masuk, dan cocok jumlah nomor unit.
 */

export const ACTIVE_CASE_MESSAGE =
  'Serial ini sedang ada laporan aktif; selesaikan lewat halaman laporannya.';
export const BROKEN_MESSAGE = 'Unit ini sudah dinyatakan rusak.';
export const PAIR_SPLIT_MESSAGE = 'Dua nomor ini milik unit berbeda';
/** Nomor ke-2 baris bukan milik unit yang ditemukan lewat nomor pertama (sama gaya dengan Keluar Gudang). */
export const PAIR_MISMATCH_MESSAGE = 'Nomor tidak cocok dengan unit yang sudah ada';
/** Dua baris satu permintaan menunjuk unit yang sama (mis. nomor 1 dan nomor 2 di baris terpisah). */
export const SAME_UNIT_MESSAGE = 'Unit ini sudah ada di baris lain';
const HISTORY_EXTRA_MESSAGE =
  'Baris yang hanya masuk riwayat tidak menerima foto bukti atau Form QC';
const ALREADY_IN_HISTORY_MESSAGE = 'Sudah tercatat';
const BU_MESSAGE = 'BU ini tidak bisa dipilih untuk Serial Number yang sudah ada';
const NOT_FOUND_MESSAGE = 'Serial Number tidak ditemukan';
const GENERIC_ITEM_MESSAGE = 'Tipe tidak ditemukan atau tidak bisa dipakai';
const PAIR_ITEM_MESSAGE = 'Unit ini punya dua serial; tipe harus berpasangan';
const FAILED_MESSAGE = 'Serial Number gagal disimpan. Coba lagi';
/** Percobaan ulang bila batch dibatalkan penjaga (serial berubah di sela) atau BU target direbut penulis lain. */
const MAX_ATTEMPTS = 6;

export type RecheckPlan =
  | { ok: true; statements: DbStatement[]; serialId: string }
  | { ok: false; message: string };

const SERIAL_STATUS_SET: readonly string[] = SERIAL_STATUSES;

/**
 * Menyusun batch cek ulang untuk satu baris Catat terhadap catatan `existing`. Hak tulis BU target diperiksa pemanggil
 * lebih dulu, tetapi diperiksa ulang di sini. Penolakan = `{ ok: false, message }` tanpa efek; galat tak terduga
 * dilempar. `outcome` `move`/`revive` (spek 2027-01-01 §2-3) memperlakukan Item baris seperti Item baru.
 */
export async function planRecheckFromRow(
  env: Env,
  actor: SerialActor,
  existing: SerialRow,
  row: SerialRowInput,
  memo: SerialLookupMemo,
  outcome: 'recheck' | 'move' | 'revive',
  mode?: SaveSerialBatchInput['mode'],
): Promise<RecheckPlan> {
  const fail = (message: string): RecheckPlan => ({ ok: false, message });
  const user = actor.effective;
  const serialId = existing.id.trim();
  const currentBuId = existing.bu_id.trim();
  if (!canWriteBu(user, row.buId)) return fail(GENERIC_ITEM_MESSAGE);

  const status = existing.status.trim() as SerialStatus;
  const existingItemId = existing.item_id.trim();
  const itemChanged = row.itemId !== existingItemId;
  const takeover = outcome !== 'recheck';
  // Catatan yang dihidupkan, atau unit Rusak yang pindah BU, mulai lagi sebagai Lolos di QC.
  const reset = outcome === 'revive' || status === 'broken';
  const itemCheck = itemChanged || takeover;
  const moves = row.buId !== currentBuId;
  if (moves) {
    const target = await env.DB.prepare(
      `SELECT code FROM business_units WHERE ${liveWhere()} AND id = ? AND status = 'active'`,
    )
      .bind(row.buId)
      .first<{ code: string }>();
    if (!target) return fail(BU_MESSAGE);
  }

  // Unit bernomor satu yang dipindah ke Item pair wajib dilengkapi SN 2 di cek ulang ini (keputusan pemilik 2026-12-28).
  let addedSerial2 = '';
  if (itemCheck) {
    if (!(await memo.activeItemWritableForBu(row.itemId, row.buId, user))) {
      return fail(GENERIC_ITEM_MESSAGE);
    }
    if (existing.serial2 !== '' && (await memo.serialCountOf(row.itemId)) !== 2) {
      return fail(PAIR_ITEM_MESSAGE);
    }
    if (existing.serial2 === '' && (await memo.serialCountOf(row.itemId)) === 2) {
      if (row.serial2 === undefined) return fail(PAIR_REQUIRED_MESSAGE);
      addedSerial2 = row.serial2;
    }
    const serial2 = existing.serial2 || addedSerial2;
    // Gerbang atas SEMUA nomor unit: baris bisa hanya memuat salah satu nomor unit berpasangan.
    const hit = await memo.arrivalMismatchFor({
      serial: existing.serial,
      ...(serial2 !== '' ? { serial2 } : {}),
      itemId: row.itemId,
    });
    if (hit !== null) {
      const info = await memo.itemForArrivalGate(row.itemId, user);
      return fail(arrivalMismatchMessage(hit.serial, info?.model ?? '', hit.mismatch));
    }
  }

  const proofMin = await memo.proofMinOf(row.itemId);
  if (mode !== 'import' && proofMin > (row.proofPhotoIds?.length ?? 0)) {
    return fail(`Tipe ini wajib foto bukti minimal ${proofMin}`);
  }
  const qc = await resolveQcResult(env, row.itemId, row.qcForm, mode === 'import');
  if (!qc.ok) return fail(qc.message);
  // Keputusan pemilik 2026-12-18: cek ulang serial yang sudah ada dengan verdict Tidak lolos wajib dilaporkan lewat
  // Lapor Rusak (`serialReports.create` `kind: 'existing'`), tidak boleh disimpan sebagai cek ulang lolos (`good`).
  if (qc.plan !== null && qc.plan.verdict === 'fail') {
    return fail(QC_FAIL_REPORT_REQUIRED_MESSAGE);
  }
  const locationName = await memo.activeLocationName(row.locationId);
  if (locationName === null) return fail(LOCATION_MESSAGE);

  const now = nextStamp(nowIso(env), existing.updated_at);
  const eventId = newId();
  // `stickers` tak dikirim: stiker bawaan untuk pindah/hidup dan baris ber-pencatat; cek ulang biasa tetap tanpa stiker.
  const picks =
    row.stickers ??
    (takeover || row.recorder !== undefined
      ? [...(await memo.applicable(row.itemId, row.buId)).values()].map((sticker) => ({
          stickerId: sticker.id,
          qty: sticker.defaultQty,
        }))
      : []);
  const stickerIds = picks.map((pick) => pick.stickerId);
  // Item diganti: semua pilihan (juga stiker yang sudah tertempel) harus berlaku bagi Item baru.
  if (itemCheck && stickerIds.length > 0) {
    const applicable = await memo.applicable(row.itemId, row.buId);
    if (stickerIds.some((id) => !applicable.has(id))) return fail(STICKER_MESSAGE);
  }
  try {
    // Stiker yang berlaku mengikuti BU target; tiap stiker tercentang +1 dan memotong stok 1 di lokasi cek ulang.
    const raise = await stickerRaise(
      env,
      { ...existing, item_id: row.itemId },
      eventId,
      row.locationId,
      stickerIds,
      user,
      now,
      false,
      row.buId,
      false,
      new Map(picks.map((pick) => [pick.stickerId, pick.qty])),
    );
    const proofStatements = await planProofAttach(env, row.proofPhotoIds, {
      actor,
      serialId,
      eventId,
      snapshot: {
        serial: serialsOf({
          serial: existing.serial,
          serial2: existing.serial2 || addedSerial2,
        }).join(' / '),
        ...(await loadStampItemInfo(env.DB, row.itemId, row.buId)),
        locationName,
        actorName: user.name,
        actorTeam: 'qc',
      },
      now,
    });

    const set: Partial<Record<SerialColumn, string | number>> = {};
    const changes: SerialChangeDto[] = [];
    if (reset) {
      set.status = 'good';
      set.custody = 'qc';
      set.open_case_id = '';
      set.transit_from_location_id = '';
      set.transit_to_location_id = '';
      set.transit_on = '';
      if (status !== 'good') {
        changes.push({
          field: 'status',
          from: SERIAL_STATUS_LABELS[status] ?? status,
          to: SERIAL_STATUS_LABELS.good,
        });
      }
    }
    if (row.locationId !== existing.location_id.trim()) {
      set.location_id = row.locationId;
      changes.push({ field: 'location', from: existing.location_name ?? '', to: locationName });
    }
    if (itemChanged) {
      set.item_id = row.itemId;
      changes.push({
        field: 'item',
        from: (await itemLabelOf(env.DB, existingItemId)) ?? '',
        to: (await itemLabelOf(env.DB, row.itemId)) ?? '',
      });
    }
    if (addedSerial2 !== '') changes.push({ field: 'serial2', from: null, to: addedSerial2 });
    if (row.testDate !== existing.test_date) {
      set.test_date = row.testDate;
      changes.push({ field: 'testDate', from: existing.test_date, to: row.testDate });
    }
    if (row.sample !== (Number(existing.sample) === 1)) {
      set.sample = row.sample ? 1 : 0;
      changes.push({
        field: 'sample',
        from: row.sample ? 'Tidak' : 'Ya',
        to: row.sample ? 'Ya' : 'Tidak',
      });
    }
    if (row.note !== '' && row.note !== existing.note) {
      set.note = row.note;
      changes.push({ field: 'note', from: existing.note, to: row.note });
    }
    changes.push(...raise.changes);
    const data: Record<string, unknown> = {
      result: 'pass',
      testDate: row.testDate,
      locationId: row.locationId,
      locationName,
      ...savedByData(actor),
    };
    if (raise.raised.length > 0) data.stickers = raise.raised;
    if (takeover) {
      const target = await env.DB.prepare('SELECT code FROM business_units WHERE id = ?')
        .bind(row.buId)
        .first<{ code: string }>();
      Object.assign(
        data,
        takeOverData(existing, { buId: row.buId, buCode: target?.code.trim() ?? '' }),
      );
      if (mode === 'new') data.asNew = true;
    }
    if (row.source !== undefined) data.source = row.source;
    if (row.inject !== undefined) Object.assign(data, injectEventData(env, row.inject));
    if (qc.plan !== null) data.qcResultId = qc.plan.resultId;

    const statements: DbStatement[] = [
      // Menghidupkan dan pindah BU lebih dulu; `updateSerialStmt` sesudahnya menjaga `updated_at`.
      ...(takeover ? takeOverStatements(env, existing, { toBuId: row.buId, now }) : []),
      updateSerialStmt(env.DB, {
        id: serialId,
        expectedUpdatedAt: existing.updated_at,
        now,
        actorEmail: user.email,
        set,
      }),
      // Item pengganti bagi unit dua nomor harus masih berpasangan saat komit.
      ...(itemCheck && (existing.serial2 !== '' || addedSerial2 !== '')
        ? [pairItemGuardStmt(env.DB, row.itemId)]
        : []),
      // Nomor yang direbut unit lain di sela = duplikat indeks unik, dinilai ulang oleh pemanggil.
      ...(addedSerial2 !== '' ? [insertSerialNumberStmt(env.DB, serialId, 2, addedSerial2)] : []),
      insertNextEventStmt(env.DB, {
        id: eventId,
        serialId,
        caseId: '',
        type: 'recheck',
        occurredOn: row.testDate,
        now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'qc',
        message: row.note,
        changes,
        data,
        clientId: row.clientId,
      }),
      ...raise.statements,
      ...(qc.plan === null
        ? []
        : qcResultStmts(env, { serialId, eventId, plan: qc.plan, actorEmail: user.email, now })
            .stmts),
      ...proofStatements,
    ];
    return { ok: true, statements, serialId };
  } catch (error) {
    if (isAppError(error) && error.code === 'VALIDATION') return fail(error.message);
    throw error;
  }
}

/**
 * Baris impor yang lebih lama dari riwayat (spek 2027-01-01 §4): satu kejadian di tanggalnya, BU-nya tercatat "Pernah di".
 * BU, Item, lokasi, status, stiker, dan stok tidak disentuh.
 */
async function planHistoryFromRow(
  env: Env,
  actor: SerialActor,
  existing: SerialRow,
  row: SerialRowInput,
  memo: SerialLookupMemo,
): Promise<RecheckPlan> {
  const fail = (message: string): RecheckPlan => ({ ok: false, message });
  const user = actor.effective;
  // Tak ditempelkan ke mana pun, jadi ditolak daripada dibuang diam-diam.
  if (row.qcForm !== undefined || row.proofPhotoIds !== undefined)
    return fail(HISTORY_EXTRA_MESSAGE);
  // Sebelum label Tipe disimpan: id sembarang tak boleh mengungkap nama Item.
  if (!(await memo.activeItemWritableForBu(row.itemId, row.buId, user))) {
    return fail(GENERIC_ITEM_MESSAGE);
  }
  const locationName = await memo.activeLocationName(row.locationId);
  if (locationName === null) return fail(LOCATION_MESSAGE);
  const target = await env.DB.prepare(
    `SELECT code FROM business_units WHERE ${liveWhere()} AND id = ?`,
  )
    .bind(row.buId)
    .first<{ code: string }>();
  if (!target) return fail(BU_MESSAGE);
  const serialId = existing.id.trim();
  const now = nextStamp(nowIso(env), existing.updated_at);
  return {
    ok: true,
    serialId,
    statements: [
      // CAS saja: serial yang berubah di sela membuat baris dinilai ulang.
      updateSerialStmt(env.DB, {
        id: serialId,
        expectedUpdatedAt: existing.updated_at,
        now,
        actorEmail: user.email,
        set: {},
      }),
      ...(row.buId === existing.bu_id.trim()
        ? []
        : [
            currentBuRowStmt(env, serialId, existing.bu_id.trim()),
            env.DB.prepare(
              'INSERT IGNORE INTO serial_business_units (serial_id, bu_id, first_at, left_at) VALUES (?, ?, ?, ?)',
            ).bind(serialId, row.buId, row.testDate, row.testDate),
          ]),
      insertNextEventStmt(env.DB, {
        id: newId(),
        serialId,
        caseId: '',
        type: 'recheck',
        occurredOn: row.testDate,
        now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'qc',
        message: row.note,
        changes: [],
        data: {
          historyOnly: true,
          entryBuId: row.buId,
          entryBuCode: target.code.trim(),
          testDate: row.testDate,
          locationId: row.locationId,
          locationName,
          itemLabel: (await itemLabelOf(env.DB, row.itemId)) ?? '',
          ...savedByData(actor),
          ...(row.source === undefined ? {} : { source: row.source }),
        },
        clientId: row.clientId,
      }),
    ],
  };
}

/**
 * Syarat dilewatinya "item aktif dan terlihat" pada `serials.stickerOptions` (jalur cek ulang): serial ada dan bertipe
 * `itemId`; `buId` boleh ditulis pengguna; BU tujuan aktif, kecuali BU saat ini (server tetap mengizinkan cek ulang di BU saat ini yang nonaktif).
 * Semua penolakan = `false` tanpa membedakan penyebab.
 */
export async function recheckStickerTargetAllowed(
  env: Env,
  user: UserContext,
  serialId: string,
  itemId: string,
  buId: string,
): Promise<boolean> {
  const existing = await loadSerialRow(env.DB, serialId);
  if (!existing || existing.item_id.trim() !== itemId) return false;
  if (!canWriteBu(user, buId)) return false;
  const currentBuId = existing.bu_id.trim();
  if (buId === currentBuId) return true;
  const target = await env.DB.prepare(
    `SELECT 1 AS ok FROM business_units WHERE ${liveWhere()} AND id = ? AND status = 'active'`,
  )
    .bind(buId)
    .first<{ ok: number }>();
  return target !== null;
}

/** Impor: baris yang tidak mengubah Item unit (sudah tercatat, hanya riwayat, atau masih harus dipilih). */
export async function importKeepsItem(env: Env, row: SerialRowInput): Promise<boolean> {
  const numbers = row.serial2 === undefined ? [row.serial] : [row.serial, row.serial2];
  const { state } = await loadEntry(env, numbers);
  const outcome = entryOutcome(
    {
      mode: 'import',
      buId: row.buId,
      date: row.testDate,
      ...(row.sameDate === undefined ? {} : { sameDate: row.sameDate }),
    },
    state,
  );
  return outcome === 'skip' || outcome === 'history' || outcome === 'choose';
}

const rechecked = (row: SerialRowInput, id: string): SerialRowResult => ({
  clientId: row.clientId,
  result: 'rechecked',
  message: '',
  id,
  serial: row.serial,
});

/**
 * Mengenali kiriman ulang baris Cek ulang (`serial_events.client_id` milik unit hidup yang SAMA dengan nomor baris)
 * SEBELUM gerbang tipe Barang Masuk. Mengembalikan `rechecked` hanya bila `client_id` benar-benar milik unit yang
 * sama (nomor 1 dan, bila diisi, nomor 2); `client_id` bekas serial lain mengembalikan `null` sehingga baris tetap
 * melewati gerbang tipe dan pemeriksaan lanjutan.
 */
export async function findRecheckReplay(
  env: Env,
  row: SerialRowInput,
  memo: SerialLookupMemo,
): Promise<SerialRowResult | null> {
  const done = await env.DB.prepare(
    `SELECT e.serial_id FROM serial_events e JOIN serials s ON s.id = e.serial_id WHERE ${liveWhere('s')} AND e.client_id = ?`,
  )
    .bind(row.clientId)
    .first<{ serial_id: string }>();
  if (!done) return null;
  const eventSerialId = done.serial_id.trim();
  const existing = await loadSerialRowByNumber(env.DB, row.serial);
  if (!existing || existing.id.trim() !== eventSerialId) return null;
  if (row.serial2 !== undefined) {
    const other = await loadSerialRowByNumber(env.DB, row.serial2);
    if (!other || other.id.trim() !== eventSerialId) return null;
  }
  memo.markUnitWritten(eventSerialId, row);
  return rechecked(row, eventSerialId);
}

/**
 * Baris Catat atas serial yang sudah ada (hidup, atau terhapus dengan nomor yang sama): cek ulang, pindah BU, atau
 * dihidupkan menurut `entryOutcome`; `null` bila belum ada (pemanggil membuat serial baru).
 * Dinilai ulang dari awal bila batch dibatalkan penjaga CAS (serial berubah di sela) atau nomor direbut penulis lain;
 * kirim ulang baris yang sama dikenali dari `client_id` kejadian (tanpa kejadian dan potongan stok ganda).
 */
export async function recheckExistingSerial(
  env: Env,
  actor: SerialActor,
  row: SerialRowInput,
  memo: SerialLookupMemo,
  mode?: SaveSerialBatchInput['mode'],
): Promise<SerialRowResult | null> {
  const user = actor.effective;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const existing = await loadSerialRowByNumber(env.DB, row.serial);
    // Nomor ke-2 baris: milik unit lain dari nomor pertama = galat jelas; nomor pertama baru tetapi nomor ke-2 sudah
    // dipakai unit hidup = duplikat (bukan cek ulang lewat nomor ke-2; keputusan implementer, lihat laporan).
    if (row.serial2 !== undefined) {
      const other = await loadSerialRowByNumber(env.DB, row.serial2);
      if (existing && other && existing.id.trim() !== other.id.trim()) {
        return {
          clientId: row.clientId,
          result: 'invalid',
          message: PAIR_SPLIT_MESSAGE,
          serial: row.serial,
        };
      }
      // Unit ditemukan tetapi nomor ke-2 baris bukan miliknya: ditolak; unit lama dilengkapi lewat Ubah data (keputusan
      // pemilik 2026-12-14). Kecuali unit bernomor satu yang pindah ke Item pair: SN 2 wajib ikut (2026-12-28).
      const completesPair =
        existing !== null &&
        existing.serial2 === '' &&
        row.itemId !== existing.item_id.trim() &&
        (await memo.serialCountOf(row.itemId)) === 2;
      if (existing && !other && !completesPair) {
        return {
          clientId: row.clientId,
          result: 'invalid',
          message: PAIR_MISMATCH_MESSAGE,
          serial: row.serial,
        };
      }
      if (!existing && other) {
        return {
          clientId: row.clientId,
          result: 'duplicate',
          message: `Serial ${row.serial2} sudah dipakai unit lain`,
          serial: row.serial,
        };
      }
    }
    const numbers = row.serial2 === undefined ? [row.serial] : [row.serial, row.serial2];
    const { row: entry, state } = await loadEntry(env, existing ? [existing.serial] : numbers);
    if (!entry || !state) return null;
    // Kirim ulang baris yang sama: kejadian dengan pengenal ini sudah ada (tanpa efek baru); pengenal milik serial lain =
    // baris tidak valid (bukan idempoten).
    const done = await env.DB.prepare('SELECT serial_id FROM serial_events WHERE client_id = ?')
      .bind(row.clientId)
      .first<{ serial_id: string }>();
    if (done) {
      if (done.serial_id.trim() !== entry.id.trim()) {
        return {
          clientId: row.clientId,
          result: 'invalid',
          message: 'Baris tidak valid',
          serial: row.serial,
        };
      }
      // Kiriman ulang baris lama sesudah serialnya dihapus tidak menghidupkannya (T8).
      if (state.deleted) {
        return {
          clientId: row.clientId,
          result: 'invalid',
          message: NOT_FOUND_MESSAGE,
          serial: row.serial,
        };
      }
      // Kiriman ulang menandai unitnya agar baris lain untuk unit yang sama dalam permintaan ini tetap ditolak.
      memo.markUnitWritten(entry.id.trim(), row);
      return rechecked(row, entry.id.trim());
    }
    // Hak tulis BU target lebih dulu: di luar hak = generik, tanpa membaca apa pun tentang catatan itu.
    if (!canWriteBu(user, row.buId)) {
      return {
        clientId: row.clientId,
        result: 'invalid',
        message: GENERIC_ITEM_MESSAGE,
        serial: row.serial,
      };
    }
    // Nomor pasangan unit yang sama tak boleh menjadi baris tersendiri dalam permintaan ini: dua kejadian dan dua potongan
    // stok untuk satu unit. Serial yang sama diulang tetap cek ulang berulang yang sah (perilaku lama).
    // Catat Baru: unit yang sudah ditulis baris lain tak boleh dipindah BU oleh baris berikutnya (stok dua kali).
    const outcome = entryOutcome(
      {
        mode: mode ?? 'recheck',
        buId: row.buId,
        date: row.testDate,
        ...(row.sameDate === undefined ? {} : { sameDate: row.sameDate }),
      },
      state,
    );
    if (
      memo.unitWrittenViaOtherNumber(entry.id.trim(), row) ||
      (mode === 'new' && outcome === 'move' && memo.unitWritten(entry.id.trim()))
    ) {
      return {
        clientId: row.clientId,
        result: 'duplicate',
        message: SAME_UNIT_MESSAGE,
        serial: row.serial,
      };
    }
    if (outcome === 'skip') {
      return {
        clientId: row.clientId,
        result: 'duplicate',
        message: ALREADY_IN_HISTORY_MESSAGE,
        serial: row.serial,
      };
    }
    if (outcome === 'choose') {
      return {
        clientId: row.clientId,
        result: 'invalid',
        message: `Tanggal catat sama dengan BU ${entry.bu_code.trim()}; pilih BU saat ini`,
        serial: row.serial,
      };
    }
    if (outcome === 'refuse-recorded') {
      return {
        clientId: row.clientId,
        result: 'duplicate',
        message: SERIAL_ALREADY_RECORDED_MESSAGE,
        serial: row.serial,
      };
    }
    const plan: RecheckPlan =
      outcome === 'recheck' || outcome === 'move' || outcome === 'revive'
        ? await planRecheckFromRow(env, actor, entry, row, memo, outcome, mode)
        : outcome === 'history'
          ? await planHistoryFromRow(env, actor, entry, row, memo)
          : {
              ok: false,
              message: outcome === 'refuse-broken' ? BROKEN_MESSAGE : ACTIVE_CASE_MESSAGE,
            };
    if (!plan.ok) {
      return {
        clientId: row.clientId,
        result: 'invalid',
        message: plan.message,
        serial: row.serial,
      };
    }
    try {
      await env.DB.batch(plan.statements);
      memo.markUnitWritten(plan.serialId, row);
      return rechecked(row, plan.serialId);
    } catch (error) {
      // Penjaga CAS gagal (serial atau klaim foto berubah), BU target direbut (PRIMARY), kejadian dengan pengenal ini
      // sudah ada (balapan kirim ulang), atau deadlock: nilai ulang dari awal.
      const retry =
        isGuardFailure(error) ||
        (error instanceof DbError &&
          (error.kind === 'deadlock' ||
            (error.kind === 'duplicate' &&
              (error.key === 'PRIMARY' ||
                error.key === 'serial_events_client_id' ||
                // Nomor direbut unit lain saat menghidupkan: nilai ulang.
                baseIndexName(error.key ?? '') === 'serials_serial' ||
                // SN 2 direbut unit lain sesudah diperiksa: nilai ulang agar pesannya menyebut sebabnya.
                baseIndexName(error.key ?? '') === 'serial_numbers'))));
      if (retry) continue;
      console.error(
        'serials.saveBatch: cek ulang gagal disimpan',
        error instanceof Error ? error.name : '',
      );
      return {
        clientId: row.clientId,
        result: 'error',
        message: FAILED_MESSAGE,
        serial: row.serial,
      };
    }
  }
  return { clientId: row.clientId, result: 'error', message: FAILED_MESSAGE, serial: row.serial };
}

interface ExistingRow {
  id: string;
  serial: string;
  item_id: string;
  bu_id: string;
  location_id: string;
  bu_code: string;
  bu_name: string;
  status: string;
  custody: string;
  open_case_id: string;
  test_date: string;
  sample: number | string;
  brand_name: string | null;
  model: string | null;
  proof_required: number | string | null;
  proof_min: number | string | null;
}

/**
 * Draft Catat: serial yang sudah ada, dengan pengungkapan MINIMAL lintas BU (spek §5.4, §7): item, BU saat ini, status,
 * laporan aktif, aturan foto, dan BU yang boleh dipilih pengguna ini. Tanpa catatan atau riwayat. Field tambahan
 * (nama BU, lokasi unit, waktu dan pelaku kejadian terakhir) hanya untuk serial yang BU saat ininya terbaca lewat
 * `serial`/`serialservice` (`readableBuIds`); pemegang `serialwh` tidak membukanya.
 */
export async function lookupSerialsMany(
  env: Env,
  user: UserContext,
  input: SerialLookupManyInput,
): Promise<SerialLookupManyOutput> {
  const serials = [
    ...new Set(
      input.serials.map(normalizeSerial).filter((serial) => serialProblem(serial) === null),
    ),
  ];
  if (serials.length === 0) return { found: [] };
  const marks = serials.map(() => '?').join(', ');
  const rows = await env.DB.prepare(
    `SELECT s.id, s.serial, s.item_id, s.bu_id, s.location_id, bu.code AS bu_code, bu.name AS bu_name, s.status, s.custody, s.open_case_id, s.test_date, s.sample, b.name AS brand_name, i.model, i.proof_required, i.proof_min FROM serials s JOIN business_units bu ON bu.id = s.bu_id LEFT JOIN items i ON i.id = s.item_id LEFT JOIN brands b ON b.id = i.brand_id WHERE ${liveWhere('s')} AND s.id IN (SELECT sn.serial_id FROM serial_numbers sn WHERE sn.serial IN (${marks}) AND sn.deleted_at = '') ORDER BY ${SERIAL_PICK_ORDER_SQL}`,
  )
    .bind(...serials)
    .all<ExistingRow>();
  // Semua nomor tiap unit (urut slot): satu unit dipetakan dari nomor MANA PUN yang dikirim, jadi nomor ke-2 pun ketemu.
  const unitIds = rows.results.map((entry) => entry.id.trim());
  const numbersOfUnit = new Map<string, string[]>();
  if (unitIds.length > 0) {
    const numbers = await env.DB.prepare(
      `SELECT serial_id, serial FROM serial_numbers WHERE serial_id IN (${unitIds.map(() => '?').join(', ')}) AND deleted_at = '' ORDER BY serial_id, slot`,
    )
      .bind(...unitIds)
      .all<{ serial_id: string; serial: string }>();
    for (const entry of numbers.results) {
      const list = numbersOfUnit.get(entry.serial_id.trim()) ?? [];
      list.push(entry.serial);
      numbersOfUnit.set(entry.serial_id.trim(), list);
    }
  }
  // Selama serial ganda lama belum disatukan: satu unit per nomor yang dikirim, catatan yang sama dengan pilihan jalur tulis.
  const picked = new Map<string, ExistingRow>();
  for (const entry of rows.results) {
    for (const number of numbersOfUnit.get(entry.id.trim()) ?? [entry.serial]) {
      if (serials.includes(number) && !picked.has(number)) picked.set(number, entry);
    }
  }
  const chosen = [...new Set(picked.values())];
  if (chosen.length === 0) return { found: [] };
  // BU nonaktif tidak dapat menjadi tujuan (server menolaknya); BU saat ini tetap boleh walau nonaktif.
  const writableAll = writableBuIds(user);
  // Pengungkapan lintas BU tetap minimal (keputusan pemilik 2026-11-25): nama BU hanya untuk BU yang terbaca pengguna.
  const readable = new Set(readableBuIds(user));
  const activeWritable = new Set(
    writableAll.length === 0
      ? []
      : (
          await env.DB.prepare(
            `SELECT id FROM business_units WHERE ${liveWhere()} AND status = 'active' AND id IN (${writableAll.map(() => '?').join(', ')})`,
          )
            .bind(...writableAll)
            .all<{ id: string }>()
        ).results.map((bu) => bu.id.trim()),
  );
  // Posisi unit dan kejadian terbaru hanya untuk serial yang BU saat ininya terbaca pengguna (peringatan scan ulang);
  // selain itu pengungkapan tetap minimal. Satu kueri per jenis untuk seluruh batch (tanpa N+1).
  const visible = chosen.filter((entry) => readable.has(entry.bu_id.trim()));
  const latest = new Map<string, { at: string; actor: string }>();
  const locationNames = new Map<string, string>();
  const openCases = new Map<string, { caseId: string; reportId: string; number: string }>();
  let qcResults = new Map<string, NonNullable<SerialExistingDto['qcResult']>>();
  let qcForms = new Map<string, SerialItemQcFormDto>();
  if (visible.length > 0) {
    const visibleIds = visible.map((entry) => entry.id.trim());
    // Hasil Form QC terbaru + definisi form aktif terbaru Tipe: gerbang pengungkapannya sama dengan field tambahan lain.
    [qcResults, qcForms] = await Promise.all([
      loadLatestQcResultSeeds(env, visibleIds),
      loadActiveQcFormsByItemIds(
        env,
        visible.map((entry) => entry.item_id.trim()),
      ),
    ]);
    const events = await env.DB.prepare(
      `SELECT e.serial_id, e.created_at, e.actor_name FROM serial_events e JOIN (SELECT serial_id, MAX(seq) AS seq FROM serial_events WHERE type <> 'inject_updated' AND LOCATE('"historyOnly":true', data_json) = 0 AND serial_id IN (${visibleIds.map(() => '?').join(', ')}) GROUP BY serial_id) m ON m.serial_id = e.serial_id AND m.seq = e.seq`,
    )
      .bind(...visibleIds)
      .all<{ serial_id: string; created_at: string; actor_name: string }>();
    for (const event of events.results) {
      latest.set(event.serial_id.trim(), { at: event.created_at.trim(), actor: event.actor_name });
    }
    const locationIds = [
      ...new Set(visible.map((entry) => entry.location_id.trim()).filter((v) => v !== '')),
    ];
    if (locationIds.length > 0) {
      const locations = await env.DB.prepare(
        `SELECT id, name FROM locations WHERE ${liveWhere()} AND id IN (${locationIds.map(() => '?').join(', ')})`,
      )
        .bind(...locationIds)
        .all<{ id: string; name: string }>();
      for (const location of locations.results)
        locationNames.set(location.id.trim(), location.name);
    }
    const openCaseIds = [
      ...new Set(visible.map((entry) => entry.open_case_id.trim()).filter((v) => v !== '')),
    ];
    if (openCaseIds.length > 0) {
      const caseRows = await env.DB.prepare(
        `SELECT c.id, c.report_id, COALESCE(NULLIF(r.number, ''), c.number) AS lp_number FROM serial_cases c LEFT JOIN serial_reports r ON r.id = c.report_id WHERE c.id IN (${openCaseIds.map(() => '?').join(', ')})`,
      )
        .bind(...openCaseIds)
        .all<{ id: string; report_id: string; lp_number: string }>();
      for (const c of caseRows.results) {
        const raw = c.lp_number.trim();
        const hash = raw.indexOf('#');
        openCases.set(c.id.trim(), {
          caseId: c.id.trim(),
          reportId: c.report_id.trim(),
          number: hash === -1 ? raw : raw.slice(0, hash),
        });
      }
    }
  }
  const found = chosen.map((entry): SerialExistingDto => {
    const id = entry.id.trim();
    const buId = entry.bu_id.trim();
    // Satu gerbang untuk semua field tambahan: BU saat ini harus terbaca pengguna.
    const reveal = readable.has(buId);
    const last = reveal ? latest.get(id) : undefined;
    const unitLocationId = entry.location_id.trim();
    const unitLocationLabel = reveal ? locationNames.get(unitLocationId) : undefined;
    const status = entry.status.trim();
    const custody = entry.custody.trim();
    const openCaseId = entry.open_case_id.trim();
    const openCaseInfo = reveal && openCaseId !== '' ? openCases.get(openCaseId) : undefined;
    const qcResult = reveal ? qcResults.get(id) : undefined;
    const qcForm = reveal ? qcForms.get(entry.item_id.trim()) : undefined;
    const required = Number(entry.proof_required ?? 0) === 1;
    const allNumbers = numbersOfUnit.get(id) ?? [entry.serial];
    return {
      // Semua nomor unit dikembalikan juga lintas BU: pengirim satu nomor memegang barangnya (keputusan 2026-12-28).
      serial: entry.serial,
      ...(allNumbers.length > 1 ? { serials: allNumbers } : {}),
      id,
      itemId: entry.item_id.trim(),
      itemLabel: `${entry.brand_name ?? ''} ${(entry.model ?? '').trim()}`.trim(),
      buId,
      buCode: entry.bu_code.trim(),
      ...(reveal ? { buName: entry.bu_name.trim() } : {}),
      status: (SERIAL_STATUS_SET.includes(status) ? status : 'good') as SerialStatus,
      ...(reveal
        ? { custody: custody === 'transit' || custody === 'service' ? custody : 'qc' }
        : {}),
      hasOpenCase: openCaseId !== '',
      ...(openCaseInfo
        ? {
            openCaseId: openCaseInfo.caseId,
            ...(openCaseInfo.reportId !== '' ? { openReportId: openCaseInfo.reportId } : {}),
            openReportNumber: openCaseInfo.number,
          }
        : {}),
      proofRequired: required,
      proofMin: Number(entry.proof_min ?? 1),
      ...(reveal && unitLocationId !== '' ? { unitLocationId } : {}),
      ...(unitLocationLabel !== undefined ? { unitLocationLabel } : {}),
      ...(reveal ? { testDate: entry.test_date, sample: Number(entry.sample) === 1 } : {}),
      ...(last ? { lastEventAt: last.at, lastActorName: publicActorName(last.actor) } : {}),
      ...(qcResult ? { qcResult } : {}),
      ...(qcForm ? { qcForm } : {}),
      // Semua BU aktif yang boleh ditulis, plus BU saat ini (klien lama membatasi pilihan dengan daftar ini).
      recheckBuIds: writableAll.filter((id) => activeWritable.has(id) || id === buId),
    };
  });
  found.sort((a, b) => (a.serial < b.serial ? -1 : a.serial > b.serial ? 1 : 0));
  return { found };
}
