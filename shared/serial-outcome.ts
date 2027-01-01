import type { SerialChangeDto } from './contract';
import type { SerialEventType, SerialStatus } from './serials';

/** Apa yang terjadi pada satu baris pencatatan serial (dipakai simpan, laporan Tidak lolos, dan pratinjau impor). */
export type EntryOutcome =
  | 'create'
  | 'revive'
  | 'recheck'
  | 'move'
  | 'history'
  | 'skip'
  | 'choose'
  | 'refuse-recorded'
  | 'refuse-case'
  | 'refuse-broken';

export interface EntryState {
  buId: string;
  status: SerialStatus;
  openCase: boolean;
  deleted: boolean;
  /** Tanggal catat terakhir (`lastEntryDate`). */
  lastDate: string;
  /** `<buId>|<tanggal>` yang sudah ada di riwayat. */
  recorded: ReadonlySet<string>;
}

/** Urutan pemeriksaan di sini bermakna: cabang pertama yang cocok menang. */
export function entryOutcome(
  row: {
    mode: 'new' | 'recheck' | 'import';
    buId: string;
    date: string;
    sameDate?: 'keep' | 'move';
  },
  state: EntryState | null,
): EntryOutcome {
  if (state === null) return 'create';
  if (state.deleted) return state.openCase ? 'refuse-case' : 'revive';
  const sameBu = row.buId === state.buId;
  if (row.mode === 'import') {
    if (state.recorded.has(`${row.buId}|${row.date}`)) return 'skip';
    if (row.date < state.lastDate) return 'history';
    if (row.date === state.lastDate) {
      if (sameBu || state.openCase || row.sameDate === 'keep') return 'history';
      if (row.sameDate === undefined) return 'choose';
    }
  }
  if (sameBu && row.mode === 'new') return 'refuse-recorded';
  if (state.openCase) return 'refuse-case';
  if (!sameBu) return 'move';
  return state.status === 'broken' ? 'refuse-broken' : 'recheck';
}

/** Keadaan sesudah `outcome` diterapkan: pratinjau impor memakainya untuk serial yang muncul beberapa kali. */
export function nextEntryState(
  state: EntryState | null,
  outcome: EntryOutcome,
  row: { buId: string; date: string },
): EntryState | null {
  const key = `${row.buId}|${row.date}`;
  if (outcome === 'create' || outcome === 'revive') {
    return {
      buId: row.buId,
      status: 'good',
      openCase: false,
      deleted: false,
      lastDate: row.date,
      recorded: new Set([key]),
    };
  }
  if (state === null) return state;
  if (outcome === 'history') return { ...state, recorded: new Set([...state.recorded, key]) };
  if (outcome !== 'recheck' && outcome !== 'move') return state;
  return {
    ...state,
    buId: row.buId,
    status: 'good',
    lastDate: row.date > state.lastDate ? row.date : state.lastDate,
    recorded: new Set([...state.recorded, key]),
  };
}

export interface EntryEvent {
  seq: number;
  type: SerialEventType;
  occurredOn: string;
  changes: readonly SerialChangeDto[];
  data: Record<string, unknown>;
}

/** Jenis kejadian yang memajukan tanggal catat terakhir. */
const DATED_TYPES: ReadonlySet<SerialEventType> = new Set<SerialEventType>([
  'recorded',
  'recheck',
  'recheck_pass',
  'recheck_fail',
  'report_failure',
  'send',
  'receive',
  'service_diagnosis',
  'declare_broken',
  'stickers_applied',
]);
/** Jenis yang berarti "serial ini pernah dicatat di BU X tanggal Y". */
const ENTRY_TYPES: ReadonlySet<SerialEventType> = new Set<SerialEventType>([
  'recorded',
  'recheck',
  'recheck_pass',
  'recheck_fail',
  'report_failure',
]);

const moveOf = (data: Record<string, unknown>) =>
  data.bu as { fromId: string; toId: string } | undefined;

/**
 * Tanggal terakhir dan pasangan BU+tanggal dari riwayat satu serial. Hanya membaca sejak `data.restored` terakhir
 * (serial terhapus dianggap tidak pernah ada). `current` = isi baris serial sekarang. Koreksi tanggal uji
 * (`data_changed`) memindahkan pencatatan terakhir yang bertanggal lama; pasangan aslinya tetap dianggap tercatat,
 * agar mengimpor ulang berkas yang sama tidak menimpa koreksi.
 */
export function entryHistory(
  events: readonly EntryEvent[],
  current: { buId: string; testDate: string },
): { lastDate: string; recorded: Set<string> } {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  const restoredAt = sorted.map((e) => Boolean(e.data.restored)).lastIndexOf(true);
  const window = sorted.slice(Math.max(0, restoredAt));
  // BU awal jendela = asal perpindahan pertama; tanpa perpindahan = BU sekarang.
  let buId = window.map((e) => moveOf(e.data)).find(Boolean)?.fromId ?? current.buId;
  const firstTestDate = window.flatMap((e) => e.changes).find((c) => c.field === 'testDate')?.from;
  let lastDate = current.testDate;
  const dated: { entryBuId: string | null; date: string }[] = [];
  const recorded = new Set<string>();
  for (const event of window) {
    const historyOnly = event.data.historyOnly === true;
    if (!historyOnly) buId = moveOf(event.data)?.toId ?? buId;
    for (const change of event.type === 'data_changed' ? event.changes : []) {
      if (change.field !== 'testDate') continue;
      const entry = [...dated]
        .reverse()
        .find((d) => d.entryBuId !== null && d.date === change.from);
      if (entry) entry.date = change.to as string;
    }
    if (!DATED_TYPES.has(event.type)) continue;
    const date =
      event.type === 'recorded'
        ? ((event.data.testDate as string | undefined) ?? firstTestDate ?? current.testDate)
        : event.occurredOn;
    // `entryBuId` null = bukan pencatatan (tak dikoreksi, tak masuk `recorded`); baris hanya-riwayat tak dikoreksi.
    const entryBuId = !ENTRY_TYPES.has(event.type)
      ? null
      : historyOnly
        ? (event.data.entryBuId as string)
        : buId;
    if (entryBuId !== null) recorded.add(`${entryBuId}|${date}`);
    if (historyOnly) {
      if (date > lastDate) lastDate = date;
    } else dated.push({ entryBuId, date });
  }
  for (const { entryBuId, date } of dated) {
    if (date > lastDate) lastDate = date;
    if (entryBuId !== null) recorded.add(`${entryBuId}|${date}`);
  }
  return { lastDate, recorded };
}
