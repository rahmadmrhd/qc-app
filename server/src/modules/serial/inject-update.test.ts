import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

let env: TestEnv;
const W = SERIAL_USERS.writer;
const AT = '2026-11-12T01:00:00.000Z';

const inject = (extra: Record<string, unknown> = {}) => ({
  outcome: 'success',
  at: AT,
  model: 'hAP',
  country: 'indonesia',
  firmware: '7.1',
  interface: 'ether3',
  ...extra,
});

const send = (
  serial = 'AB12',
  extra: Record<string, unknown> = {},
  email: string = W,
): Promise<{ ok: boolean; data?: Json; error?: Json }> =>
  restCall(env, email, 'serials.updateInject', { serial, inject: inject(extra) }) as Promise<{
    ok: boolean;
    data?: Json;
    error?: Json;
  }>;

const events = async () =>
  (
    await env.DB.prepare(
      "SELECT type, case_id, message, occurred_on, data_json FROM serial_events WHERE serial_id = 'sn1' AND type = 'inject_updated' ORDER BY seq",
    ).all<{
      type: string;
      case_id: string;
      message: string;
      occurred_on: string;
      data_json: string;
    }>()
  ).results;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedSerialWorld(env);
  await seedSerial(env, {
    id: 'sn1',
    serial: 'AB12',
    serial2: 'CD34',
    stickers: [{ stickerId: 's1', qty: 1 }],
  });
  await env.DB.prepare(
    "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, '')",
  ).run();
});

describe('serials.updateInject', () => {
  test('mencatat satu kejadian tanpa mengubah status, posisi, laporan, atau stok', async () => {
    expect((await send()).data).toEqual({ recorded: true });
    const [event] = await events();
    expect(event?.case_id).toBe('');
    expect(event?.message).toBe('');
    expect(event?.occurred_on).toBe('2026-11-12');
    expect(JSON.parse(event?.data_json ?? '{}')).toEqual({ inject: inject() });
    const row = await env.DB.prepare(
      "SELECT status, custody, location_id, open_case_id FROM serials WHERE id = 'sn1'",
    ).first<Json>();
    expect(row).toMatchObject({
      status: 'good',
      custody: 'qc',
      location_id: 'loc-sby',
      open_case_id: '',
    });
    const stock = await env.DB.prepare(
      "SELECT (SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-sby') AS stock, (SELECT qty FROM serial_stickers WHERE serial_id = 'sn1' AND sticker_id = 's1') AS applied, (SELECT COUNT(*) FROM sticker_stock_entries WHERE serial_id = 'sn1') AS entries",
    ).first<Json>();
    expect([Number(stock?.stock), Number(stock?.applied), Number(stock?.entries)]).toEqual([
      10, 1, 0,
    ]);
  });

  test('waktu sama atau lebih lama tidak dicatat, yang lebih baru dicatat', async () => {
    await send();
    expect((await send()).data).toEqual({ recorded: false });
    expect((await send('AB12', { at: '2026-11-12T00:30:00.000Z' })).data).toEqual({
      recorded: false,
    });
    expect((await send('AB12', { at: '2026-11-12T02:00:00.000Z' })).data).toEqual({
      recorded: true,
    });
    expect(await events()).toHaveLength(2);
  });

  test('jam PC terlalu maju dijepit ke jam server; kiriman ulang tidak menggandakan', async () => {
    const at = '2027-01-01T00:00:00.000Z';
    expect((await send('AB12', { at })).data).toEqual({ recorded: true });
    env.clock.set(Date.parse('2026-11-12T04:00:00.000Z'));
    expect((await send('AB12', { at })).data).toEqual({ recorded: false });
    const all = await events();
    expect(all).toHaveLength(1);
    expect(JSON.parse(all[0]?.data_json ?? '{}').inject.at).toBe('2026-11-12T03:00:00.000Z');
  });

  test('serials.saveBatch menjepit waktu inject yang terlalu maju dengan aturan yang sama', async () => {
    const res = await restCall(env, W, 'serials.saveBatch', {
      rows: [
        {
          clientId: '11111111-1111-4111-8111-111111111111',
          serial: 'NEW1',
          itemId: 'i-a1',
          buId: 'bu-a',
          testDate: '2026-11-12',
          locationId: 'loc-sby',
          sample: false,
          note: '',
          stickers: [],
          inject: inject({ at: '2027-01-01T00:00:00.000Z' }),
        },
      ],
    });
    expect(res.ok).toBe(true);
    const event = await env.DB.prepare(
      "SELECT e.data_json FROM serial_events e JOIN serials s ON s.id = e.serial_id WHERE s.serial = 'NEW1' AND e.type = 'recorded'",
    ).first<{ data_json: string }>();
    expect(JSON.parse(event?.data_json ?? '{}').inject.at).toBe('2026-11-12T03:00:00.000Z');
    // Hasil yang sama menyusul (jawaban Simpan pertama hilang) = tidak digandakan; yang lebih baru tetap dicatat.
    env.clock.set(Date.parse('2026-11-12T04:00:00.000Z'));
    expect((await send('NEW1', { at: '2027-01-01T00:00:00.000Z' })).data).toEqual({
      recorded: false,
    });
    expect((await send('NEW1', { at: '2026-11-12T03:30:00.000Z' })).data).toEqual({
      recorded: true,
    });
  });

  test('cek ulang lewat serials.saveBatch menjepit waktu inject dengan aturan yang sama', async () => {
    await seedSerial(env, { id: 'sn2', serial: 'EF56' });
    const res = await restCall(env, W, 'serials.saveBatch', {
      rows: [
        {
          clientId: '22222222-2222-4222-8222-222222222222',
          serial: 'EF56',
          itemId: 'i-a1',
          buId: 'bu-a',
          testDate: '2026-11-12',
          locationId: 'loc-sby',
          sample: false,
          note: '',
          stickers: [],
          inject: inject({ at: '2027-01-01T00:00:00.000Z' }),
        },
      ],
    });
    expect((res as Json).data.results[0].result).toBe('rechecked');
    const event = await env.DB.prepare(
      "SELECT data_json FROM serial_events WHERE serial_id = 'sn2' AND type = 'recheck'",
    ).first<{ data_json: string }>();
    expect(JSON.parse(event?.data_json ?? '{}')).toMatchObject({
      inject: { at: '2026-11-12T03:00:00.000Z' },
      injectSentAt: '2027-01-01T00:00:00.000Z',
    });
  });

  test('waktu tanpa format ISO disimpan sebagai ISO UTC', async () => {
    expect((await send('AB12', { at: '2026-11-12T08:00:00+07:00' })).data).toEqual({
      recorded: true,
    });
    const [event] = await events();
    expect(JSON.parse(event?.data_json ?? '{}').inject.at).toBe(AT);
  });

  test('dua kiriman serentak = satu kejadian, keduanya sukses', async () => {
    const [a, b] = await Promise.all([send(), send()]);
    expect([a?.ok, b?.ok]).toEqual([true, true]);
    expect([a?.data.recorded, b?.data.recorded].sort()).toEqual([false, true]);
    expect(await events()).toHaveLength(1);
  });

  test('bukan kejadian terakhir di peringatan scan ulang', async () => {
    const last = async () => {
      const res = await restCall(env, W, 'serials.lookupMany', { serials: ['AB12'] });
      if (!res.ok) throw new Error('lookupMany gagal');
      return (res.data as Json).found[0]?.lastEventAt;
    };
    const before = await last();
    expect(before).toBeString();
    expect((await send()).data).toEqual({ recorded: true });
    expect(await last()).toBe(before);
  });

  test('nomor ke-2 unit pair menemukan unit yang sama', async () => {
    expect((await send('cd34')).data).toEqual({ recorded: true });
    expect(await events()).toHaveLength(1);
  });

  test('tak ada, BU tanpa hak tulis, atau terhapus = NOT_FOUND', async () => {
    await seedSerial(env, { id: 'sn9', serial: 'ZZ99', buId: 'bu-b' });
    expect((await send('NOPE1')).error?.code).toBe('NOT_FOUND');
    expect((await send('ZZ99')).error?.code).toBe('NOT_FOUND');
    // Boleh membaca BU B tetapi tidak menulisnya.
    expect((await send('ZZ99', {}, SERIAL_USERS.mixed)).error?.code).toBe('NOT_FOUND');
    await env.DB.prepare(
      "UPDATE serials SET deleted_at = '2026-11-12T00:00:00.000Z' WHERE id = 'sn1'",
    ).run();
    expect((await send()).error?.code).toBe('NOT_FOUND');
    expect(await events()).toHaveLength(0);
  });

  test('outcome selain success dan bentuk tak sah ditolak', async () => {
    for (const extra of [{ outcome: 'failed' }, { outcome: 'cancelled' }, { at: 'kemarin' }]) {
      expect((await send('AB12', extra)).error?.code).toBe('VALIDATION');
    }
    expect(await events()).toHaveLength(0);
  });
});

describe('serials.updateInject dengan bukti pencatat', () => {
  const B = SERIAL_USERS.both;
  const sendAs = async (email: string, recorder: string, serial = 'AB12') =>
    (await restCall(env, email, 'serials.updateInject', {
      serial,
      inject: inject(),
      recorder,
    })) as { ok: boolean; data?: Json; error?: Json };
  const proofOf = async (email: string): Promise<string> =>
    ((await restCall(env, email, 'auth.me', undefined)) as { data: { recorder: string } }).data
      .recorder;
  const actor = () =>
    env.DB.prepare(
      "SELECT e.actor_name, e.data_json, s.updated_by, s.bu_id FROM serial_events e JOIN serials s ON s.id = e.serial_id WHERE e.type = 'inject_updated'",
    ).first<{ actor_name: string; data_json: string; updated_by: string; bu_id: string }>();
  const nameOf = async (email: string): Promise<string> =>
    (
      await env.DB.prepare('SELECT name FROM users WHERE email = ?')
        .bind(email)
        .first<{ name: string }>()
    )?.name ?? '';

  test('dikirim akun lain: pelaku = pencatat, penyimpan dicatat, BU tetap', async () => {
    expect((await sendAs(B, await proofOf(W))).data).toEqual({ recorded: true });
    const row = await actor();
    expect(row).toMatchObject({ actor_name: await nameOf(W), updated_by: W, bu_id: 'bu-a' });
    expect(JSON.parse(row?.data_json ?? '{}').savedBy).toBe(await nameOf(B));
  });

  test('bukti tak sah: pelaku = penyimpan', async () => {
    expect((await sendAs(B, 'bukan-bukti')).data).toEqual({ recorded: true });
    expect(await actor()).toMatchObject({ actor_name: await nameOf(B), updated_by: B });
  });

  test('serial terhapus tetap NOT_FOUND dan tidak hidup lagi', async () => {
    const proof = await proofOf(W);
    await env.DB.prepare("UPDATE serials SET deleted_at = ? WHERE id = 'sn1'").bind(AT).run();
    await env.DB.prepare("UPDATE serial_numbers SET deleted_at = ? WHERE serial_id = 'sn1'")
      .bind(AT)
      .run();
    expect((await sendAs(B, proof)).error?.code).toBe('NOT_FOUND');
    expect(await events()).toEqual([]);
  });
});
