import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { brandIdOf } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { arrivalMismatchMessage } from '@shared/arrival';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
// Pencatat hanya punya `serial: edit` di BU A (tanpa izin `arrival` sama sekali).
const W = SERIAL_USERS.writer;
const call = async (id: string, input: unknown, email: string = W): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;

let counter = 0;
const cid = () => `ag00${String(++counter).padStart(4, '0')}-0000-4000-8000-000000000000`;

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    clientId: cid(),
    serial: 'SN-001',
    itemId: 'i-a1',
    buId: 'bu-a',
    testDate: '2026-11-12',
    locationId: 'loc-sby',
    sample: false,
    note: '',
    ...overrides,
  };
}

const save = (rows: Record<string, unknown>[], email: string = W) =>
  call('serials.saveBatch', { rows }, email);
const resultsOf = (out: CallOut): Json[] => (out.data as Json).results;

interface SeedArrival {
  id: string;
  number: string;
  status?: 'active' | 'draft';
  arrivedOn?: string;
  poNumber?: string;
  note?: string;
  buId?: string;
  createdAt?: string;
  rows: Array<{ serial: string; itemId: string; sku?: string; cartonId?: string }>;
}

async function seedArrival(entry: SeedArrival): Promise<void> {
  const createdAt = entry.createdAt ?? '2026-11-12T01:00:00.000Z';
  await env.DB.prepare(
    'INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      entry.id,
      entry.number,
      entry.status ?? 'active',
      `imp-${entry.id}`,
      entry.arrivedOn ?? '2026-11-12',
      entry.poNumber ?? '',
      brandIdOf('Merk'),
      entry.buId ?? 'bu-a',
      entry.note ?? '',
      'kedatangan.xlsx',
      entry.rows.length,
      createdAt,
      'importer@gmail.com',
      createdAt,
      'importer@gmail.com',
    )
    .run();
  for (const [index, r] of entry.rows.entries()) {
    await env.DB.prepare(
      'INSERT INTO arrival_rows (id, entry_id, serial, sku, item_id, carton_id, seq, chunk_index) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
    )
      .bind(
        `${entry.id}-r${index + 1}`,
        entry.id,
        r.serial,
        r.sku ?? 'Beta',
        r.itemId,
        r.cartonId ?? 'CTN-01',
        index + 1,
      )
      .run();
  }
}

const countSerials = async (): Promise<number> =>
  Number(
    (await env.DB.prepare('SELECT COUNT(*) AS n FROM serials').first<{ n: number | string }>())
      ?.n ?? 0,
  );

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
  await env.DB.prepare(
    "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 20, ''), ('s2', 'loc-sby', 20, '')",
  ).run();
});

describe('saveBatch: gerbang tipe Barang Masuk', () => {
  test('baris baru bertipe salah ditolak dengan pesan persis; di luar entry dan tipe cocok tersimpan', async () => {
    await seedArrival({
      id: 'arr-1',
      number: 'BM/B/2611-0003',
      buId: 'bu-b',
      poNumber: 'PO-RAHASIA-99',
      note: 'Catatan rahasia gudang',
      rows: [
        { serial: 'SN-WRONG', itemId: 'i-a2', cartonId: 'CZ-100' },
        { serial: 'SN-MATCH', itemId: 'i-a1', cartonId: 'CZ-101' },
        { serial: 'SN-OTHER-SECRET', itemId: 'i-a2', cartonId: 'CZ-102' },
      ],
    });

    const out = await save([
      row({ serial: 'SN-WRONG', itemId: 'i-a1' }),
      row({ serial: 'SN-MATCH', itemId: 'i-a1' }),
      row({ serial: 'SN-FREE', itemId: 'i-a1' }),
    ]);
    expect(out.ok).toBe(true);
    const [wrong, matched, free] = resultsOf(out);

    // Pencatat tanpa izin `arrival` dan BU entry berbeda tetap ditolak; pesan hanya memuat tipe, nomor, karton.
    expect(wrong.result).toBe('invalid');
    expect(wrong.message).toBe(
      arrivalMismatchMessage('SN-WRONG', 'Alfa', {
        itemName: 'Beta',
        entryNumber: 'BM/B/2611-0003',
        cartonId: 'CZ-100',
      }),
    );
    expect(wrong.message).not.toContain('PO-RAHASIA-99');
    expect(wrong.message).not.toContain('Catatan rahasia');
    expect(wrong.message).not.toContain('SN-OTHER-SECRET');

    expect(matched.result).toBe('created');
    expect(free.result).toBe('created');
    expect(await countSerials()).toBe(2);
  });

  test('serial pair: nomor 2 salah tipe dan nomor tertukar kolom tetap tertangkap', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
    await seedArrival({
      id: 'arr-pair',
      number: 'BM/A/2611-0005',
      rows: [
        { serial: 'PAIR-1', itemId: 'i-a2', cartonId: 'K-PAIR' },
        { serial: 'PAIR-2', itemId: 'i-a2', cartonId: 'K-PAIR' },
      ],
    });

    // Nomor 1 di luar entry, nomor 2 ada di entry bertipe Beta -> ditolak menyebut PAIR-2.
    const [secondWrong] = resultsOf(
      await save([row({ serial: 'FREE-1', serial2: 'PAIR-2', itemId: 'i-a1' })]),
    );
    expect(secondWrong.result).toBe('invalid');
    expect(secondWrong.message).toBe(
      arrivalMismatchMessage('PAIR-2', 'Alfa', {
        itemName: 'Beta',
        entryNumber: 'BM/A/2611-0005',
        cartonId: 'K-PAIR',
      }),
    );

    // Nomor 2 unit diketik pada kolom nomor 1 -> tetap tertangkap.
    const [swapped] = resultsOf(
      await save([row({ serial: 'PAIR-2', serial2: 'FREE-2', itemId: 'i-a1' })]),
    );
    expect(swapped.result).toBe('invalid');
    expect(swapped.message).toBe(
      arrivalMismatchMessage('PAIR-2', 'Alfa', {
        itemName: 'Beta',
        entryNumber: 'BM/A/2611-0005',
        cartonId: 'K-PAIR',
      }),
    );
    expect(await countSerials()).toBe(0);
  });

  test('cek ulang serial yang sudah tercatat tetapi item baris berbeda dari rujukan kedatangan ditolak', async () => {
    await seedSerial(env, { id: 'sn-exist', serial: 'SN-REC', itemId: 'i-a1', buId: 'bu-a' });
    await seedArrival({
      id: 'arr-rec',
      number: 'BM/A/2611-0006',
      rows: [{ serial: 'SN-REC', itemId: 'i-a2', cartonId: 'K-REC' }],
    });

    const [res] = resultsOf(await save([row({ serial: 'SN-REC', itemId: 'i-a1' })]));
    expect(res.result).toBe('invalid');
    expect(res.message).toBe(
      arrivalMismatchMessage('SN-REC', 'Alfa', {
        itemName: 'Beta',
        entryNumber: 'BM/A/2611-0006',
        cartonId: 'K-REC',
      }),
    );
    const events = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM serial_events WHERE serial_id = ?',
    )
      .bind('sn-exist')
      .first<{ n: number | string }>();
    expect(Number(events?.n)).toBe(1);
  });

  test('kiriman ulang clientId yang sudah tersimpan tetap idempoten walau rujukan baru bertipe berbeda', async () => {
    const firstRow = row({ serial: 'SN-REPLAY', itemId: 'i-a1' });
    const [first] = resultsOf(await save([firstRow]));
    expect(first.result).toBe('created');

    // Entry kedatangan baru masuk belakangan menyebut tipe lain: replay clientId tidak boleh ditolak.
    await seedArrival({
      id: 'arr-late',
      number: 'BM/A/2611-0007',
      rows: [{ serial: 'SN-REPLAY', itemId: 'i-a2', cartonId: 'K-LATE' }],
    });

    const [replay] = resultsOf(await save([firstRow]));
    expect(replay.result).toBe('created');
    expect(replay.id).toBe(first.id);
    expect(await countSerials()).toBe(1);
  });

  test('entry draft diabaikan, entry terbaru menang, dan hapus entry terbaru mengembalikan rujukan lama', async () => {
    await seedArrival({
      id: 'arr-old',
      number: 'BM/A/2611-0001',
      arrivedOn: '2026-11-10',
      rows: [{ serial: 'SN-HIST', itemId: 'i-a2', cartonId: 'K-OLD' }],
    });
    await seedArrival({
      id: 'arr-draft',
      number: '',
      status: 'draft',
      arrivedOn: '2026-11-13',
      rows: [{ serial: 'SN-HIST', itemId: 'i-a1', cartonId: 'K-DRAFT' }],
    });

    // Draft diabaikan: rujukan aktif tetap arr-old (Beta), jadi i-a1 ditolak.
    const [againstOld] = resultsOf(await save([row({ serial: 'SN-HIST', itemId: 'i-a1' })]));
    expect(againstOld.result).toBe('invalid');
    expect(againstOld.message).toContain('BM/A/2611-0001');

    // Entry aktif lebih baru menetapkan i-a1 (Alfa): i-a2 ditolak merujuk entry baru.
    await seedArrival({
      id: 'arr-new',
      number: 'BM/A/2611-0002',
      arrivedOn: '2026-11-12',
      rows: [{ serial: 'SN-HIST', itemId: 'i-a1', cartonId: 'K-NEW' }],
    });
    const [againstNew] = resultsOf(await save([row({ serial: 'SN-HIST', itemId: 'i-a2' })]));
    expect(againstNew.result).toBe('invalid');
    expect(againstNew.message).toContain('BM/A/2611-0002');

    // Hapus entry terbaru: rujukan kembali ke arr-old (Beta), sehingga i-a2 lolos tersimpan.
    await env.DB.prepare(
      "UPDATE arrival_entries SET deleted_at = '2026-11-14T00:00:00.000Z', deleted_by = 'admin@gmail.com' WHERE id = 'arr-new'",
    ).run();
    const [afterDelete] = resultsOf(await save([row({ serial: 'SN-HIST', itemId: 'i-a2' })]));
    expect(afterDelete.result).toBe('created');
  });
});

describe('reportNew: gerbang tipe Barang Masuk', () => {
  test('serial baru bertipe salah ditolak VALIDATION pada itemId dengan pesan persis', async () => {
    await seedArrival({
      id: 'arr-rep',
      number: 'BM/B/2611-0010',
      buId: 'bu-b',
      rows: [{ serial: 'SN-REP-BAD', itemId: 'i-a2', cartonId: 'K-REP' }],
    });

    const out = await call('serials.reportNew', {
      serial: 'SN-REP-BAD',
      itemId: 'i-a1',
      buId: 'bu-a',
      locationId: 'loc-sby',
      occurredOn: '2026-11-12',
      message: 'Port LAN mati',
    });
    expect(out.ok).toBe(false);
    const expected = arrivalMismatchMessage('SN-REP-BAD', 'Alfa', {
      itemName: 'Beta',
      entryNumber: 'BM/B/2611-0010',
      cartonId: 'K-REP',
    });
    expect(out.error.code).toBe('VALIDATION');
    expect(out.error.message).toBe(expected);
    expect(out.error.fields).toEqual({ itemId: expected });
    expect(await countSerials()).toBe(0);
  });

  test('serial pair pada reportNew memeriksa serial2 juga; tipe cocok lolos', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
    await seedArrival({
      id: 'arr-rep2',
      number: 'BM/A/2611-0011',
      rows: [{ serial: 'SN-P2-BAD', itemId: 'i-a2', cartonId: 'K-P2' }],
    });

    const bad = await call('serials.reportNew', {
      serial: 'SN-P1-OK',
      serial2: 'SN-P2-BAD',
      itemId: 'i-a1',
      buId: 'bu-a',
      locationId: 'loc-sby',
      occurredOn: '2026-11-12',
      message: 'Mati total',
    });
    expect(bad.ok).toBe(false);
    expect(bad.error.code).toBe('VALIDATION');
    expect(bad.error.fields.itemId).toBe(
      arrivalMismatchMessage('SN-P2-BAD', 'Alfa', {
        itemName: 'Beta',
        entryNumber: 'BM/A/2611-0011',
        cartonId: 'K-P2',
      }),
    );

    const good = await call('serials.reportNew', {
      serial: 'SN-P1-OK',
      serial2: 'SN-P2-OK',
      itemId: 'i-a1',
      buId: 'bu-a',
      locationId: 'loc-sby',
      occurredOn: '2026-11-12',
      message: 'Mati total',
    });
    expect(good.ok).toBe(true);
    expect(await countSerials()).toBe(1);
  });
});
