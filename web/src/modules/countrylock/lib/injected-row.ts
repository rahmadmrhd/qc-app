import { normalizeSerial, type SerialInject, serialProblem } from '@shared/serials';
import {
  applyBulk,
  type BulkPatch,
  clearOutcome,
  detachSentRow,
  type StagingRow,
  sentPartsOf,
} from '@/modules/serial/lib/draft';
import { todayWib } from '@/modules/serial/lib/locations';

/** Bahan satu baris draft dari hasil inject: Tipe katalog (= Item Serial Number), BU, dan lokasi dari form inject. */
export interface InjectedRowInput {
  serial: string;
  itemId: string;
  itemLabel: string;
  buId: string;
  buLabel: string;
  locationId: string;
  locationLabel: string;
  /** Kunci idempoten baris; bawaan dibuat pemanggil (`ctx.clientId`). Mode Multi menurunkannya dari id peristiwa. */
  clientId?: string;
  /** Cap waktu inject (ISO) dari peristiwa Multi: tanggal uji WIB dan `capturedAt` dihitung darinya, bukan saat dicatat. */
  injectedAt?: string;
  /** Jumlah nomor per unit item (2 = berpasangan). Baris pair lahir tanpa `serial2`: pengguna mengisinya di tabel. */
  serialCount?: 1 | 2;
  /** Hasil inject yang sudah final (mode Multi); mode Tunggal mengisinya belakangan lewat `recordInject`. */
  inject?: SerialInject;
}

/**
 * Item, BU, dan lokasi baris yang belum sukses mengikuti percobaan inject terbaru (keputusan pemilik 2026-12-30). Nilai
 * kosong tidak menghapus isian. SN 2 tidak pernah dibuang: baris yang menjadi bernomor satu menahan Simpan sampai
 * operator mengosongkannya.
 */
export function retargetRow(row: StagingRow, input: InjectedRowInput): StagingRow {
  const itemChanged = input.itemId !== '' && input.itemId !== row.itemId;
  // Item yang sama pun dapat berganti jumlah nomor per unit.
  const countChanged =
    input.itemId !== '' &&
    input.serialCount !== undefined &&
    input.serialCount !== (row.serialCount ?? 1);
  const patch: BulkPatch = {
    ...(itemChanged
      ? { itemId: input.itemId, itemLabel: input.itemLabel, serialCount: input.serialCount ?? 1 }
      : countChanged
        ? { serialCount: input.serialCount }
        : {}),
    ...(input.buId !== '' && input.buId !== row.buId
      ? { buId: input.buId, buLabel: input.buLabel }
      : {}),
    ...(input.locationId !== '' && input.locationId !== row.locationId
      ? { locationId: input.locationId, locationLabel: input.locationLabel }
      : {}),
  };
  if (Object.keys(patch).length === 0) return row;
  const [next = row] = applyBulk([row], new Set([row.clientId]), patch);
  // Minimum foto milik Item lama; yang baru ditegakkan server.
  const { proofMin: _old, ...withoutProofMin } = next;
  const retargeted: StagingRow = {
    ...(itemChanged ? withoutProofMin : next),
    ...(row.serial2 === undefined ? {} : { serial2: row.serial2 }),
  };
  // Pesan penolakan server milik target lama; baris yang mungkin sudah tersimpan juga melepas kiriman lamanya.
  if (!row.attempted) return clearOutcome(retargeted);
  return detachSentRow(retargeted, row.sentKey === undefined ? row : sentPartsOf(row.sentKey));
}

/**
 * Suntingan operator atas isian yang dapat dibuang `retargetRow` (Item, BU, lokasi, stiker, hasil Form QC, Lolos/Tidak
 * lolos) dicap waktunya: peristiwa inject yang terjadi sebelumnya (mis. tertahan karena draft gagal disimpan) tidak boleh
 * menimpanya.
 */
export function stampTargetEdits(
  previous: readonly StagingRow[],
  next: StagingRow[],
  at: string,
): StagingRow[] {
  const before = new Map(previous.map((row) => [row.clientId, row]));
  return next.map((row) => {
    const old = before.get(row.clientId);
    const edited =
      old !== undefined &&
      (old.itemId !== row.itemId ||
        old.buId !== row.buId ||
        old.locationId !== row.locationId ||
        // `null` = stiker bawaan (belum dipilih): kembali ke sana bukan isian yang bisa hilang.
        (row.stickers !== null && old.stickers !== row.stickers) ||
        old.qcForm !== row.qcForm ||
        old.verdict !== row.verdict ||
        old.failNote !== row.failNote);
    return edited ? { ...row, injectTarget: { id: old.injectTarget?.id ?? '', at } } : row;
  });
}

/**
 * Baris draft untuk serial yang baru di-inject (`source: 'countrylock'`, serial terkunci di tabel). Serial dinormalisasi
 * seperti di web (MAC `aa:bb:..` menjadi heksadesimal polos). Serial tak sah tetap dibuat sebagai baris bermasalah:
 * perangkat sudah ter-inject, jadi catatannya tak boleh hilang. Item atau lokasi kosong (katalog tak aktif) ditandai
 * `unresolved` supaya pengguna melengkapinya di tabel.
 */
export function buildInjectedRow(
  input: InjectedRowInput,
  ctx: { clientId: string; now: Date },
): StagingRow {
  const serial = normalizeSerial(input.serial);
  const at = input.injectedAt === undefined ? Number.NaN : Date.parse(input.injectedAt);
  const now = Number.isNaN(at) ? ctx.now : new Date(at);
  const problem = serialProblem(serial);
  const unresolved: ('item' | 'location')[] = [];
  if (input.itemId === '') unresolved.push('item');
  if (input.locationId === '') unresolved.push('location');
  return {
    clientId: input.clientId ?? ctx.clientId,
    serial,
    mode: 'new',
    itemId: input.itemId,
    itemLabel: input.itemLabel,
    buId: input.buId,
    buLabel: input.buLabel,
    testDate: todayWib(now.getTime()),
    locationId: input.locationId,
    locationLabel: input.locationLabel,
    sample: false,
    note: '',
    capturedAt: now.toISOString(),
    source: 'countrylock',
    stickers: null,
    proofPhotos: [],
    selected: false,
    ...(input.serialCount === 2 ? { serialCount: 2 as const } : {}),
    ...(input.inject ? { inject: input.inject } : {}),
    ...(problem === null
      ? {}
      : {
          result: 'invalid' as const,
          message: problem === 'empty' ? 'Serial tidak boleh kosong' : 'Serial tidak sah',
        }),
    ...(unresolved.length > 0 ? { unresolved } : {}),
  };
}
