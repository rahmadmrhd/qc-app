import { describe, expect, test } from 'bun:test';
import {
  type EntryEvent,
  type EntryOutcome,
  type EntryState,
  entryHistory,
  entryOutcome,
  nextEntryState,
} from './serial-outcome';

type Mode = 'new' | 'recheck' | 'import';
const MODES: Mode[] = ['new', 'recheck', 'import'];

const state = (patch: Partial<EntryState> = {}): EntryState => ({
  buId: 'A',
  status: 'good',
  openCase: false,
  deleted: false,
  lastDate: '2026-02-02',
  recorded: new Set(['A|2026-02-02']),
  ...patch,
});
/** Tanggal default lebih baru daripada `lastDate`, jadi mode `import` sampai ke baris bawah tabel. */
const row = (
  mode: Mode,
  patch: { buId?: string; date?: string; sameDate?: 'keep' | 'move' } = {},
) => ({
  mode,
  buId: 'A',
  date: '2026-03-03',
  ...patch,
});

/** Satu baris tabel: keadaan, isian baris, dan hasil untuk new, recheck, import. */
const TABLE: [string, EntryState | null, Parameters<typeof row>[1], EntryOutcome[]][] = [
  ['tidak ada catatan', null, {}, ['create', 'create', 'create']],
  [
    'terhapus, laporan terbuka',
    state({ deleted: true, openCase: true }),
    {},
    ['refuse-case', 'refuse-case', 'refuse-case'],
  ],
  ['terhapus', state({ deleted: true }), {}, ['revive', 'revive', 'revive']],
  [
    'laporan terbuka, BU sama',
    state({ openCase: true }),
    {},
    ['refuse-recorded', 'refuse-case', 'refuse-case'],
  ],
  [
    'laporan terbuka, BU beda',
    state({ openCase: true }),
    { buId: 'B' },
    ['refuse-case', 'refuse-case', 'refuse-case'],
  ],
  [
    'BU sama, Rusak',
    state({ status: 'broken' }),
    {},
    ['refuse-recorded', 'refuse-broken', 'refuse-broken'],
  ],
  ['BU sama', state(), {}, ['refuse-recorded', 'recheck', 'recheck']],
  ['BU beda, Lolos', state(), { buId: 'B' }, ['move', 'move', 'move']],
  ['BU beda, Rusak', state({ status: 'broken' }), { buId: 'B' }, ['move', 'move', 'move']],
];

describe('entryOutcome', () => {
  test.each(
    TABLE.flatMap(([name, entry, patch, expected]) =>
      MODES.map((mode, i) => [name, mode, entry, patch, expected[i] as EntryOutcome] as const),
    ),
  )('%s, mode %s', (_name, mode, entry, patch, expected) => {
    expect(entryOutcome(row(mode, patch), entry)).toBe(expected);
  });

  test.each(['2026-02-02', '2026-01-01'])(
    'import serial terhapus bertanggal %s tetap revive',
    (date) => {
      expect(entryOutcome(row('import', { date }), state({ deleted: true }))).toBe('revive');
    },
  );

  test.each([
    ['BU+tanggal sudah tercatat', { date: '2026-02-02' }, {}, 'skip'],
    ['tanggal lebih lama', { date: '2026-01-01' }, {}, 'history'],
    ['lebih lama pada serial Rusak', { date: '2026-01-01' }, { status: 'broken' }, 'history'],
    ['lebih lama pada serial berlaporan', { date: '2026-01-01' }, { openCase: true }, 'history'],
    ['tanggal sama di BU sama', { date: '2026-02-02' }, { recorded: new Set<string>() }, 'history'],
    [
      'tanggal sama BU beda, keep',
      { buId: 'B', date: '2026-02-02', sameDate: 'keep' },
      {},
      'history',
    ],
    [
      'tanggal sama BU beda, laporan terbuka',
      { buId: 'B', date: '2026-02-02', sameDate: 'move' },
      { openCase: true },
      'history',
    ],
    ['tanggal sama BU beda, tanpa pilihan', { buId: 'B', date: '2026-02-02' }, {}, 'choose'],
    ['tanggal sama BU beda, move', { buId: 'B', date: '2026-02-02', sameDate: 'move' }, {}, 'move'],
  ] as const)('import: %s', (_name, patch, entry, expected) => {
    expect(entryOutcome(row('import', patch), state(entry))).toBe(expected);
  });
});

const event = (seq: number, patch: Partial<EntryEvent> = {}): EntryEvent => ({
  seq,
  type: 'recorded',
  occurredOn: '2026-12-31',
  changes: [],
  data: {},
  ...patch,
});
const move = (fromId: string, toId: string) => ({
  bu: { fromId, fromCode: fromId, toId, toCode: toId },
});

describe('entryHistory: koreksi tanggal uji', () => {
  const A10 = event(1, { data: { testDate: '2026-11-10' } });
  const fix = (seq: number, from: string, to: string) =>
    event(seq, { type: 'data_changed', changes: [{ field: 'testDate', from, to }] });
  const read = (events: EntryEvent[], testDate: string) =>
    entryHistory(events, { buId: 'A', testDate });

  test('lastDate memakai tanggal koreksi; pasangan asli tetap dianggap tercatat', () => {
    const out = read([A10, fix(2, '2026-11-10', '2026-11-01')], '2026-11-01');
    expect(out.lastDate).toBe('2026-11-01');
    expect([...out.recorded].sort()).toEqual(['A|2026-11-01', 'A|2026-11-10']);
  });

  test('koreksi beruntun', () => {
    const events = [A10, fix(2, '2026-11-10', '2026-11-08'), fix(3, '2026-11-08', '2026-11-02')];
    const out = read(events, '2026-11-02');
    expect(out.lastDate).toBe('2026-11-02');
    expect(out.recorded.has('A|2026-11-10')).toBe(true);
    expect(out.recorded.has('A|2026-11-02')).toBe(true);
  });

  test('cek ulang sesudah koreksi menentukan lastDate', () => {
    const events = [
      A10,
      fix(2, '2026-11-10', '2026-11-01'),
      event(3, { type: 'recheck', occurredOn: '2026-11-08' }),
    ];
    expect(read(events, '2026-11-08').lastDate).toBe('2026-11-08');
  });

  test('tanpa pencatatan bertanggal X (atau hanya riwayat) tak ada yang dikoreksi', () => {
    const history = event(2, {
      type: 'recheck',
      occurredOn: '2026-11-03',
      data: { historyOnly: true, entryBuId: 'B' },
    });
    const out = read([A10, history, fix(3, '2026-11-03', '2026-11-20')], '2026-11-10');
    expect(out.lastDate).toBe('2026-11-10');
    expect([...out.recorded].sort()).toEqual(['A|2026-11-10', 'B|2026-11-03']);
  });
});

describe('entryHistory', () => {
  test('recheck_pass dan recheck_fail dihitung sudah ada di riwayat', () => {
    const events = [
      event(1, { data: { testDate: '2026-01-05' } }),
      event(2, { type: 'recheck_pass', occurredOn: '2026-02-01' }),
      event(3, { type: 'recheck_fail', occurredOn: '2026-02-03' }),
    ];
    const out = entryHistory(events, { buId: 'A', testDate: '2026-01-05' });
    expect([...out.recorded]).toEqual(['A|2026-01-05', 'A|2026-02-01', 'A|2026-02-03']);
    expect(out.lastDate).toBe('2026-02-03');
  });

  test('recorded lama tidak memakai hari pencatatan', () => {
    expect(entryHistory([event(1)], { buId: 'A', testDate: '2026-01-05' }).lastDate).toBe(
      '2026-01-05',
    );
  });

  test('recorded memakai data.testDate, atau from perubahan testDate pertama', () => {
    const current = { buId: 'A', testDate: '2026-03-03' };
    expect([
      ...entryHistory([event(1, { data: { testDate: '2026-01-01' } })], current).recorded,
    ]).toEqual(['A|2026-01-01']);
    const changed = event(2, {
      type: 'data_changed',
      changes: [{ field: 'testDate', from: '2026-01-02', to: '2026-03-03' }],
    });
    // Pasangan asli, ditambah hasil koreksinya.
    expect([...entryHistory([changed, event(1)], current).recorded]).toEqual([
      'A|2026-01-02',
      'A|2026-03-03',
    ]);
  });

  test('inject_updated, note, dan data_changed tidak memajukan lastDate', () => {
    const events = [
      event(1, { data: { testDate: '2026-01-05' } }),
      event(2, { type: 'inject_updated' }),
      event(3, { type: 'note' }),
      event(4, { type: 'data_changed' }),
    ];
    expect(entryHistory(events, { buId: 'A', testDate: '2026-01-05' }).lastDate).toBe('2026-01-05');
  });

  test('aksi alur memajukan lastDate tanpa menambah recorded', () => {
    const events = [
      event(1, { data: { testDate: '2026-01-05' } }),
      event(2, { type: 'send', occurredOn: '2026-02-09' }),
    ];
    const history = entryHistory(events, { buId: 'A', testDate: '2026-01-05' });
    expect(history.lastDate).toBe('2026-02-09');
    expect([...history.recorded]).toEqual(['A|2026-01-05']);
  });

  test('BU dirunut lewat perpindahan; historyOnly memakai BU miliknya', () => {
    const events = [
      event(1, { data: { testDate: '2026-01-05' } }),
      event(2, { type: 'recheck', occurredOn: '2026-03-10', data: move('A', 'B') }),
      event(3, {
        type: 'recheck',
        occurredOn: '2026-02-02',
        data: { historyOnly: true, entryBuId: 'C' },
      }),
      event(4, { type: 'recheck', occurredOn: '2026-04-01' }),
    ];
    expect([...entryHistory(events, { buId: 'B', testDate: '2026-04-01' }).recorded]).toEqual([
      'A|2026-01-05',
      'B|2026-03-10',
      'C|2026-02-02',
      'B|2026-04-01',
    ]);
  });

  test('kejadian sebelum data.restored diabaikan', () => {
    const events = [
      event(1, { data: { testDate: '2026-09-09' } }),
      event(2, { type: 'recheck', occurredOn: '2026-10-10', data: move('X', 'A') }),
      event(3, {
        type: 'recheck',
        occurredOn: '2026-01-05',
        data: { restored: { deletedAt: '2026-12-01T00:00:00.000Z' } },
      }),
    ];
    const history = entryHistory(events, { buId: 'A', testDate: '2026-01-05' });
    expect(history.lastDate).toBe('2026-01-05');
    expect([...history.recorded]).toEqual(['A|2026-01-05']);
  });
});

const FILES = [
  { buId: 'A', date: '2026-01-05' },
  { buId: 'B', date: '2026-03-10' },
  { buId: 'C', date: '2026-02-02' },
];
const permutations = <T>(list: T[]): T[][] =>
  list.length < 2
    ? [list]
    : list.flatMap((head, i) =>
        permutations(list.filter((_, j) => j !== i)).map((tail) => [head, ...tail]),
      );

test.each(permutations(FILES).map((files) => [files.map((f) => f.buId).join(''), files] as const))(
  'tiga berkas BU urutan %s berakhir di BU bertanggal terbaru',
  (_order, files) => {
    const events: EntryEvent[] = [];
    let current = { buId: '', testDate: '' };
    for (const file of files) {
      const entry: EntryState | null =
        events.length === 0
          ? null
          : { ...state({ buId: current.buId }), ...entryHistory(events, current) };
      const outcome = entryOutcome({ mode: 'import', ...file }, entry);
      const data: Record<string, unknown> =
        outcome === 'history'
          ? { historyOnly: true, entryBuId: file.buId }
          : outcome === 'move'
            ? move(current.buId, file.buId)
            : { testDate: file.date };
      events.push(
        event(events.length + 1, {
          type: outcome === 'create' ? 'recorded' : 'recheck',
          occurredOn: file.date,
          data,
        }),
      );
      expect(['create', 'move', 'history']).toContain(outcome);
      if (outcome !== 'history') current = { buId: file.buId, testDate: file.date };
    }
    expect(current.buId).toBe('B');
    const recorded = [...entryHistory(events, current).recorded];
    recorded.sort((a, b) => a.slice(2).localeCompare(b.slice(2)));
    expect(recorded).toEqual(['A|2026-01-05', 'C|2026-02-02', 'B|2026-03-10']);
  },
);

test.each(permutations(FILES).map((files) => [files.map((f) => f.buId).join(''), files] as const))(
  'nextEntryState urutan %s: BU akhir B, dan baris yang sama sesudahnya dilewati',
  (_order, files) => {
    let entry: EntryState | null = null;
    for (const file of files) {
      entry = nextEntryState(entry, entryOutcome({ mode: 'import', ...file }, entry), file);
    }
    expect(entry?.buId).toBe('B');
    for (const file of files) expect(entryOutcome({ mode: 'import', ...file }, entry)).toBe('skip');
  },
);
