import type { PendingEntry } from '@countrylock/pending';
import { SERIAL_LIMITS } from '@shared/serials';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { isSafeToReload } from '@/app/pwa/safe-reload';
import type { StagingRow } from '@/modules/serial/lib/draft';
import { createFakeBridge } from './fake-bridge';
import type { InjectedRowInput } from './lib/injected-row';
import { AUTOSAVE_DELAY_MS, useDraftRows } from './use-draft-rows';

const input = (serial: string): InjectedRowInput => ({
  serial,
  itemId: 'item-1',
  itemLabel: 'RB-750',
  buId: 'bu-1',
  buLabel: 'DEF - BU',
  locationId: 'loc-1',
  locationLabel: 'QC-A - QC',
});

const savedRow = (serial: string) => ({
  clientId: `cid-${serial}-00000000`,
  serial,
  itemId: 'item-1',
  itemLabel: 'RB-750',
  buId: 'bu-1',
  buLabel: 'DEF - BU',
  testDate: '2026-11-18',
  locationId: 'loc-1',
  locationLabel: 'QC-A - QC',
  sample: false,
  note: '',
  capturedAt: '2026-11-18T08:00:00.000Z',
  source: 'countrylock',
  stickers: null,
  proofPhotos: [],
});

const ready = async (bridge = createFakeBridge()) => {
  const view = renderHook(() => useDraftRows(bridge));
  await waitFor(() => expect(view.result.current.status).not.toBe('loading'));
  return { bridge, ...view };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('useDraftRows', () => {
  test('memuat draft tersimpan', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    const { result } = await ready(bridge);
    expect(result.current.status).toBe('ready');
    expect(result.current.rows.map((row) => row.serial)).toEqual(['AB12']);
    expect(result.current.isRegistered('ab12')).toBe(true);
  });

  test('addInjected menambah baris countrylock dan menyimpannya seketika', async () => {
    const { bridge, result } = await ready();
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.addInjected(input('ab12'));
    });
    expect(outcome).toBe('added');
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0]).toMatchObject({ serial: 'AB12', source: 'countrylock' });
    expect(bridge.draftRows).toHaveLength(1);
    expect(bridge.draftRows[0]).toMatchObject({ serial: 'AB12' });
  });

  test('serial yang sama (termasuk varian MAC) tidak digandakan', async () => {
    const { bridge, result } = await ready();
    const outcomes: string[] = [];
    await act(async () => {
      outcomes.push(await result.current.addInjected(input('aa:bb:cc:dd:ee:ff')));
      outcomes.push(await result.current.addInjected(input('AABBCCDDEEFF')));
      outcomes.push(await result.current.addInjected(input('aabbccddeeff')));
    });
    expect(outcomes).toEqual(['added', 'duplicate', 'duplicate']);
    expect(bridge.draftRows).toHaveLength(1);
  });

  test('addInjected memakai clientId dan injectedAt dari peristiwa; clientId yang sama tidak digandakan', async () => {
    const { bridge, result } = await ready();
    const outcomes: string[] = [];
    await act(async () => {
      outcomes.push(
        await result.current.addInjected({
          ...input('ab12'),
          clientId: 'multi-evt-0001',
          injectedAt: '2026-11-18T20:30:00.000Z',
        }),
      );
      // Peristiwa dikirim ulang dengan serial berbentuk lain: tetap duplikat lewat clientId.
      outcomes.push(
        await result.current.addInjected({ ...input('zz99'), clientId: 'multi-evt-0001' }),
      );
    });
    expect(outcomes).toEqual(['added', 'duplicate']);
    expect(bridge.draftRows).toHaveLength(1);
    expect(bridge.draftRows[0]).toMatchObject({
      clientId: 'multi-evt-0001',
      serial: 'AB12',
      capturedAt: '2026-11-18T20:30:00.000Z',
      testDate: '2026-11-19',
    });
  });

  test('draft penuh: addInjected menolak dan isFull menyala', async () => {
    const bridge = createFakeBridge();
    for (let i = 0; i < SERIAL_LIMITS.tableRows; i++) bridge.draftRows.push(savedRow(`S${i}`));
    const { result } = await ready(bridge);
    expect(result.current.isFull).toBe(true);
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.addInjected(input('BARU1'));
    });
    expect(outcome).toBe('full');
    expect(result.current.rows).toHaveLength(SERIAL_LIMITS.tableRows);
  });

  test('draft.load gagal: status error, tidak pernah menyimpan (termasuk lewat replace dan addInjected)', async () => {
    const save = vi.fn(async () => undefined);
    const bridge = createFakeBridge({
      draft: {
        load: async () => {
          throw new Error('Draft tersimpan rusak: isinya tidak terbaca.');
        },
        save,
      },
    });
    const { result } = await ready(bridge);
    expect(result.current.status).toBe('error');
    expect(result.current.error).toContain('Draft tersimpan rusak');
    act(() => result.current.replace([]));
    await expect(result.current.addInjected(input('AB12'))).rejects.toThrow('Draft belum siap');
    expect(save).not.toHaveBeenCalled();
  });

  test('replace menyimpan setelah jeda; unmount memaksa simpan perubahan yang tertunda', async () => {
    const { bridge, result, unmount } = await ready();
    vi.useFakeTimers();
    const next = [{ ...savedRow('AB12'), selected: false }] as never;
    act(() => result.current.replace(next));
    expect(bridge.draftRows).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(bridge.draftRows).toHaveLength(1);

    act(() => result.current.replace([]));
    expect(bridge.draftRows).toHaveLength(1);
    unmount();
    await vi.advanceTimersByTimeAsync(0);
    expect(bridge.draftRows).toHaveLength(0);
  });

  test('unmount menyimpan lewat rantai: simpan lambat yang masih mengantre tidak menimpa suntingan terakhir', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writes: string[][] = [];
    let first = true;
    const bridge = createFakeBridge({
      draft: {
        save: async (rows) => {
          if (first) {
            first = false;
            await gate;
          }
          writes.push(rows.map((row) => String((row as { serial: string }).serial)));
        },
      },
    });
    const { result, unmount } = await ready(bridge);
    // Inject: penyimpanan pertama tertahan (lambat).
    let pending: Promise<string> | undefined;
    act(() => {
      pending = result.current.addInjected(input('AB12'));
    });
    // Operator mengedit tabel lalu menutup halaman sebelum jeda simpan habis.
    act(() => result.current.replace([]));
    unmount();
    release();
    await pending;
    await waitFor(() => expect(writes.length).toBeGreaterThanOrEqual(2));
    // Penulisan TERAKHIR = suntingan terakhir (tabel kosong), bukan snapshot lama yang menimpanya.
    expect(writes[writes.length - 1]).toEqual([]);
  });

  test('kegagalan simpan mengisi saveFailed', async () => {
    const bridge = createFakeBridge({
      draft: {
        save: async () => {
          throw new Error('disk penuh');
        },
      },
    });
    const { result } = await ready(bridge);
    await act(async () => {
      await result.current.addInjected(input('AB12'));
    });
    expect(result.current.saveFailed).toBe(true);
    // Baris tetap ada di memori meski penyimpanan gagal.
    expect(result.current.rows).toHaveLength(1);
  });

  test('addInjected: simpan gagal = unsaved; panggilan ulang (clientId sama) menyimpan tanpa baris ganda', async () => {
    let failing = true;
    const bridge = createFakeBridge({
      draft: {
        save: async (rows) => {
          if (failing) throw new Error('disk penuh');
          bridge.draftRows.splice(0, bridge.draftRows.length, ...structuredClone([...rows]));
        },
      },
    });
    const { result } = await ready(bridge);
    const evt = { ...input('AB12'), clientId: 'multi-evt-0001' };
    let first: string | undefined;
    await act(async () => {
      first = await result.current.addInjected(evt);
    });
    expect(first).toBe('unsaved');
    expect(bridge.draftRows).toHaveLength(0);

    failing = false;
    let second: string | undefined;
    await act(async () => {
      second = await result.current.addInjected(evt);
    });
    expect(second).toBe('duplicate');
    expect(result.current.rows).toHaveLength(1);
    expect(bridge.draftRows).toHaveLength(1);

    let third: string | undefined;
    await act(async () => {
      third = await result.current.addInjected(evt);
    });
    expect(third).toBe('duplicate');
  });

  describe('migrasi pending', () => {
    const pending = (serial: string, extra: Partial<PendingEntry> = {}): PendingEntry => ({
      serial,
      brand: 'mikrotik',
      tipe: 'RB-750',
      date: '2026-11-17',
      timestamp: '2026-11-17T08:00:00.000Z',
      buId: 'bu-1',
      buLabel: 'DEF - BU',
      locationId: 'loc-1',
      locationLabel: 'QC-A - QC',
      itemId: 'item-1',
      clientId: `cid-${serial}-00000000`,
      ...extra,
    });

    test('memindahkan pending lama ke draft lalu menghapusnya dari pending', async () => {
      const bridge = createFakeBridge();
      bridge.pendingList.push(pending('AA11'), pending('OLD1', { itemId: undefined }));
      const { result } = await ready(bridge);
      expect(result.current.rows.map((row) => row.serial)).toEqual(['AA11', 'OLD1']);
      expect(result.current.rows[1]?.unresolved).toEqual(['item']);
      await waitFor(() => expect(bridge.pendingList).toHaveLength(0));
      expect(bridge.draftRows).toHaveLength(2);
    });

    test('pending.remove gagal: tidak menggandakan baris pada muat berikutnya', async () => {
      const bridge = createFakeBridge({
        pending: {
          remove: async () => {
            throw new Error('gagal');
          },
        },
      });
      bridge.pendingList.push(pending('AA11'));
      const first = await ready(bridge);
      await waitFor(() => expect(bridge.draftRows).toHaveLength(1));
      first.unmount();
      const second = await ready(bridge);
      expect(second.result.current.rows).toHaveLength(1);
    });

    test('draft gagal disimpan: pending tidak dihapus', async () => {
      const bridge = createFakeBridge({
        draft: {
          save: async () => {
            throw new Error('disk penuh');
          },
        },
      });
      bridge.pendingList.push(pending('AA11'));
      const { result } = await ready(bridge);
      await waitFor(() => expect(result.current.saveFailed).toBe(true));
      expect(bridge.pendingList).toHaveLength(1);
    });
  });

  describe('recordInject: hasil inject menempel pada baris draft', () => {
    const INJECT = {
      outcome: 'failed' as const,
      at: '2026-12-24T03:00:00.000Z',
      model: 'RB941',
      country: 'Indonesia',
      firmware: 'AC',
      interface: 'ether3',
    };

    test('hasil gagal menandai perlu dicek ulang dan tersimpan; inject ulang yang sukses menghapus tandanya', async () => {
      const { bridge, result } = await ready();
      await act(async () => {
        await result.current.addInjected(input('aa:bb:cc:dd:ee:ff'));
        await result.current.recordInject('AA:BB:CC:DD:EE:FF', INJECT);
      });
      expect(result.current.needsRecheck.has('AABBCCDDEEFF')).toBe(true);
      expect(bridge.draftRows[0]).toMatchObject({ inject: INJECT });
      await act(() =>
        result.current.recordInject('aabbccddeeff', { ...INJECT, outcome: 'success' }),
      );
      expect(result.current.needsRecheck.size).toBe(0);
      expect(bridge.draftRows).toHaveLength(1);
    });

    test('inject ulang lewat Multi (serial sudah ada) memperbarui hasilnya; hasil lama tidak menimpa yang baru', async () => {
      const { result } = await ready();
      await act(async () => {
        await result.current.addInjected(input('ab12'));
        await result.current.recordInject('ab12', INJECT);
      });
      const newer = { ...INJECT, outcome: 'success' as const, at: '2026-12-24T04:00:00.000Z' };
      await act(async () => {
        expect(
          await result.current.addInjected({ ...input('ab12'), clientId: 'm1', inject: newer }),
        ).toBe('duplicate');
      });
      expect(result.current.rows).toHaveLength(1);
      expect(result.current.rows[0]?.inject).toEqual(newer);
      await act(async () => {
        await result.current.addInjected({ ...input('ab12'), clientId: 'm2', inject: INJECT });
      });
      expect(result.current.rows[0]?.inject).toEqual(newer);
    });

    test('penyimpanan gagal menahan muat ulang otomatis sampai berhasil', async () => {
      let broken = true;
      const bridge = createFakeBridge({
        draft: {
          load: async () => [],
          save: async () => {
            if (broken) throw new Error('disk');
          },
        },
      });
      const { result } = renderHook(() => useDraftRows(bridge));
      await waitFor(() => expect(result.current.status).toBe('ready'));
      expect(isSafeToReload()).toBe(true);
      await act(async () => {
        expect(await result.current.addInjected(input('ab12'))).toBe('unsaved');
      });
      expect(isSafeToReload()).toBe(false);
      broken = false;
      await act(() => result.current.recordInject('ab12', INJECT));
      await waitFor(() => expect(isSafeToReload()).toBe(true));
    });

    test('hasil Multi yang gagal tersimpan dicoba simpan lagi, bukan dianggap selesai', async () => {
      let broken = false;
      const save = vi.fn(async () => {
        if (broken) throw new Error('disk');
      });
      const bridge = createFakeBridge({ draft: { load: async () => [], save } });
      const { result } = await ready(bridge);
      await act(async () => {
        await result.current.addInjected(input('ab12'));
      });
      broken = true;
      const event = { ...input('ab12'), clientId: 'm1', inject: INJECT };
      await act(async () => {
        expect(await result.current.addInjected(event)).toBe('unsaved');
        expect(await result.current.addInjected(event)).toBe('unsaved');
      });
      broken = false;
      await act(async () => {
        expect(await result.current.addInjected(event)).toBe('duplicate');
      });
      expect(save).toHaveBeenCalledTimes(4);
    });

    test('serial yang tidak ada di draft diabaikan', async () => {
      const { result } = await ready();
      await act(() => result.current.recordInject('XX', INJECT));
      expect(result.current.rows).toEqual([]);
    });
  });
});

describe('inject ulang memperbarui target baris yang belum sukses (keputusan pemilik 2026-12-30)', () => {
  const failed = (at: string) =>
    ({ outcome: 'failed', at, model: 'RB', country: '', firmware: '', interface: '' }) as const;
  const second: InjectedRowInput = {
    ...input('AB12'),
    clientId: 'inj-evt-2',
    itemId: 'item-2',
    itemLabel: 'RB-2',
    buId: 'bu-2',
    buLabel: 'B2 - BU',
    locationId: 'loc-2',
    locationLabel: 'L2',
  };
  const target2 = {
    itemId: 'item-2',
    itemLabel: 'RB-2',
    buId: 'bu-2',
    buLabel: 'B2 - BU',
    locationId: 'loc-2',
    locationLabel: 'L2',
  };
  const seeded = async (extra: Record<string, unknown> = {}) => {
    const bridge = createFakeBridge();
    bridge.draftRows.push({
      ...savedRow('AB12'),
      inject: failed('2026-11-18T08:00:00.000Z'),
      ...extra,
    });
    return ready(bridge);
  };

  test('baris gagal yang disunting manual ditimpa dan tersimpan; stiker dan foto wajib lama dibuang', async () => {
    const { bridge, result } = await seeded({ stickers: [], proofMin: 2, note: 'catatan' });
    await act(async () => {
      expect(await result.current.addInjected(second)).toBe('duplicate');
    });
    expect(bridge.draftRows[0]).toMatchObject({ ...target2, stickers: null, note: 'catatan' });
    expect(bridge.draftRows[0]).not.toHaveProperty('proofMin');
    expect(result.current.rows).toHaveLength(1);
  });

  test('baris sukses tidak ditimpa; hasil terbaru tetap dicatat', async () => {
    const { result } = await seeded({
      inject: { ...failed('2026-11-18T08:00:00.000Z'), outcome: 'success' },
    });
    await act(async () => {
      await result.current.addInjected({ ...second, inject: failed('2099-01-01T00:00:00.000Z') });
    });
    expect(result.current.rows[0]).toMatchObject({ itemId: 'item-1', buId: 'bu-1' });
    expect(result.current.rows[0]?.inject?.at).toBe('2099-01-01T00:00:00.000Z');
  });

  test('peristiwa lama yang diputar ulang tidak menimpa percobaan yang lebih baru, juga sesudah dimuat ulang', async () => {
    const { bridge, result, unmount } = await seeded();
    await act(async () => {
      // Tahap verifikasi percobaan 2: target baru, hasilnya belum ada.
      await result.current.addInjected(second);
    });
    unmount();
    const again = await ready(bridge);
    await act(async () => {
      await again.result.current.addInjected({
        ...input('AB12'),
        clientId: 'inj-evt-1',
        inject: failed('2026-11-18T09:00:00.000Z'),
      });
    });
    expect(again.result.current.rows[0]).toMatchObject(target2);
  });

  test('peristiwa akhir percobaan yang sama tidak menimpa suntingan operator sesudahnya', async () => {
    const { result } = await seeded();
    await act(async () => {
      await result.current.addInjected(second);
    });
    act(() =>
      result.current.replace((rows) => rows.map((row) => ({ ...row, locationId: 'loc-3' }))),
    );
    await act(async () => {
      await result.current.addInjected({ ...second, inject: failed('2099-01-01T00:00:00.000Z') });
    });
    expect(result.current.rows[0]).toMatchObject({ locationId: 'loc-3', itemId: 'item-2' });
  });

  test('Item sama: pilihan stiker utuh', async () => {
    const { result } = await seeded({ stickers: [] });
    await act(async () => {
      await result.current.addInjected({ ...input('AB12'), clientId: 'inj-evt-2' });
    });
    expect(result.current.rows[0]?.stickers).toEqual([]);
  });

  test('nilai kosong tidak menghapus isian baris', async () => {
    const { result } = await seeded();
    await act(async () => {
      await result.current.addInjected({
        ...input('AB12'),
        clientId: 'inj-evt-2',
        itemId: '',
        buId: '',
        locationId: '',
      });
    });
    expect(result.current.rows[0]).toMatchObject({
      itemId: 'item-1',
      buId: 'bu-1',
      locationId: 'loc-1',
    });
  });

  test('pair menjadi tunggal: SN 2 tidak dibuang; tunggal menjadi pair: SN 2 diminta', async () => {
    const { result } = await seeded({ serial2: 'CD34', serialCount: 2 });
    await act(async () => {
      await result.current.addInjected(second);
    });
    expect(result.current.rows[0]).toMatchObject({ serial2: 'CD34', serialCount: 1 });
    await act(async () => {
      await result.current.addInjected({
        ...second,
        clientId: 'inj-evt-3',
        itemId: 'item-3',
        serialCount: 2,
        // Waktu eksplisit: dua percobaan tanpa waktu dapat jatuh di milidetik yang sama.
        inject: failed('2099-01-01T00:00:00.000Z'),
      });
    });
    expect(result.current.rows[0]).toMatchObject({ serial2: 'CD34', serialCount: 2 });
  });
});

describe('peristiwa inject yang diputar ulang (review 2026-12-30)', () => {
  const inject = (outcome: 'success' | 'failed', at: string) =>
    ({ outcome, at, model: 'RB', country: '', firmware: '', interface: '' }) as const;
  // Baris sudah sukses oleh percobaan 1; percobaan 2 gagal dengan target lain.
  const second: InjectedRowInput = {
    ...input('AB12'),
    clientId: 'inj-evt-2',
    itemId: 'item-2',
    itemLabel: 'RB-2',
    locationId: 'loc-2',
    inject: inject('failed', '2026-11-18T10:00:00.000Z'),
  };
  const seeded = async (bridge = createFakeBridge()) => {
    bridge.draftRows.push({
      ...savedRow('AB12'),
      inject: inject('success', '2026-11-18T09:00:00.000Z'),
    });
    return ready(bridge);
  };

  test.each([
    ['tersimpan', false],
    ['belum tersimpan', true],
  ])('%s: target baris yang tadinya sukses tidak berubah', async (_name, broken) => {
    const bridge = createFakeBridge();
    const { result } = await seeded(bridge);
    const save = bridge.draft.save;
    if (broken) bridge.draft.save = async () => Promise.reject(new Error('disk'));
    await act(async () => {
      expect(await result.current.addInjected(second)).toBe(broken ? 'unsaved' : 'duplicate');
    });
    bridge.draft.save = save;
    await act(async () => {
      expect(await result.current.addInjected(second)).toBe('duplicate');
    });
    expect(bridge.draftRows[0]).toMatchObject({ itemId: 'item-1', locationId: 'loc-1' });
  });

  test('percobaan yang lebih lama atau berwaktu sama tidak menurunkan hasil sukses', async () => {
    const { result } = await seeded();
    for (const at of ['2026-11-18T08:30:00.000Z', '2026-11-18T09:00:00.000Z']) {
      await act(async () => {
        await result.current.addInjected({ ...second, inject: inject('failed', at) });
      });
    }
    expect(result.current.rows[0]?.inject?.outcome).toBe('success');
  });

  test('Item sama: jumlah nomor per unit ikut percobaan terbaru', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    const { result } = await ready(bridge);
    await act(async () => {
      await result.current.addInjected({
        ...input('AB12'),
        clientId: 'inj-evt-2',
        serialCount: 2,
      });
    });
    expect(result.current.rows[0]).toMatchObject({ serialCount: 2 });
  });

  test('target berubah membuang pesan penolakan server lama', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    const { result } = await ready(bridge);
    act(() =>
      result.current.replace((rows) =>
        rows.map((row) => ({ ...row, result: 'invalid' as const, message: 'Tipe salah' })),
      ),
    );
    await act(async () => {
      await result.current.addInjected(second);
    });
    expect(result.current.rows[0]).not.toHaveProperty('message');
    expect(result.current.rows[0]).not.toHaveProperty('result');
  });

  test('peristiwa tertahan tidak menimpa suntingan operator sesudah percobaan itu', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    const { result } = await ready(bridge);
    act(() =>
      result.current.replace((rows) => rows.map((row) => ({ ...row, locationId: 'loc-3' }))),
    );
    await act(async () => {
      await result.current.addInjected(second);
    });
    expect(result.current.rows[0]).toMatchObject({ itemId: 'item-1', locationId: 'loc-3' });
  });

  test.each([
    ['stiker', { stickers: [{ stickerId: 's-1', name: 'S', qty: 1 }] }],
    ['hasil Tidak lolos', { verdict: 'fail' as const, failNote: 'lecet' }],
  ])(
    '%s diisi operator: peristiwa tertahan tidak membuangnya, juga sesudah dimuat ulang',
    async (_name, patch) => {
      const bridge = createFakeBridge();
      bridge.draftRows.push(savedRow('AB12'));
      const first = await ready(bridge);
      vi.useFakeTimers();
      act(() => first.result.current.replace((rows) => rows.map((row) => ({ ...row, ...patch }))));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      });
      vi.useRealTimers();
      first.unmount();
      const { result } = await ready(bridge);
      await act(async () => {
        await result.current.addInjected(second);
      });
      expect(result.current.rows[0]).toMatchObject({ itemId: 'item-1', ...patch });
    },
  );
});

describe('useDraftRows: pencatat baris', () => {
  const recorder = (name: string) => ({
    name,
    email: `${name.toLowerCase()}@x.id`,
    proof: `bukti-${name}`,
  });

  const signedIn = async (bridge = createFakeBridge()) => {
    let current: ReturnType<typeof recorder> | null = recorder('Ani');
    const view = renderHook(() => useDraftRows(bridge, () => current));
    await waitFor(() => expect(view.result.current.status).toBe('ready'));
    return {
      bridge,
      ...view,
      switchTo: (next: ReturnType<typeof recorder> | null) => {
        current = next;
      },
    };
  };

  test('baris baru dicap akun yang membuatnya; disunting akun lain tidak berganti', async () => {
    const { result, switchTo } = await signedIn();
    await act(async () => {
      await result.current.addInjected(input('ab12'));
    });
    act(() =>
      result.current.replace((rows) => [...rows, savedRow('CD34') as unknown as StagingRow]),
    );
    switchTo(recorder('Budi'));
    act(() => result.current.replace((rows) => rows.map((row) => ({ ...row, note: 'ubah' }))));
    expect(result.current.rows.map((row) => row.recorder?.name)).toEqual(['Ani', 'Ani']);
    await act(async () => {
      await result.current.addInjected(input('ef56'));
    });
    expect(result.current.rows.at(-1)?.recorder?.name).toBe('Budi');
  });

  test('baris lama dan baris tanpa akun tidak pernah dicap, juga saat clientId berganti', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    const { result, switchTo } = await signedIn(bridge);
    expect(result.current.rows[0]?.recorder).toBeNull();
    act(() =>
      result.current.replace((rows) =>
        rows.map((row) => ({ ...row, clientId: 'cid-baru-000000000' })),
      ),
    );
    expect(result.current.rows[0]?.recorder).toBeNull();
    switchTo(null);
    await act(async () => {
      await result.current.addInjected(input('cd34'));
    });
    expect(result.current.rows.at(-1)?.recorder).toBeNull();
  });

  test('baris tersimpan: bukti pencatatnya ikut ke antrean inject', async () => {
    const { result } = await signedIn();
    await act(async () => {
      await result.current.addInjected(input('ab12'));
    });
    const row = result.current.rows[0] as StagingRow;
    act(() => result.current.saved([{ row, mayDiffer: true }]));
    expect(localStorage.getItem('qc.countrylock.inject-queue')).toContain(row.recorder?.proof);
    localStorage.removeItem('qc.countrylock.inject-queue');
  });

  test('akun dibaca sekali per replace, berapa pun baris barunya', async () => {
    const account = vi.fn(() => null);
    const bridge = createFakeBridge();
    const view = renderHook(() => useDraftRows(bridge, account));
    await waitFor(() => expect(view.result.current.status).toBe('ready'));
    act(() =>
      view.result.current.replace([
        savedRow('AA11') as unknown as StagingRow,
        savedRow('BB22') as unknown as StagingRow,
      ]),
    );
    expect(account).toHaveBeenCalledTimes(1);
  });

  test('entri pending lama masuk draft tanpa pencatat', async () => {
    const bridge = createFakeBridge();
    await bridge.pending.add({
      serial: 'PD01',
      brand: 'ubiquiti',
      capturedAt: '2026-11-18T08:00:00.000Z',
    } as unknown as PendingEntry);
    const { result } = await signedIn(bridge);
    expect(result.current.rows.map((row) => [row.serial, row.recorder])).toEqual([['PD01', null]]);
  });
});

describe('absorb (draft localStorage lama ke draft bersama)', () => {
  const recorder = { name: 'Ani', email: 'ani@x.id', proof: 'p' };
  const legacy = (serial: string, serial2?: string) =>
    ({
      ...savedRow(serial),
      clientId: `lama-${serial}-000000`,
      serial2,
      recorder,
    }) as unknown as StagingRow;

  test('menambah dan menyimpan; serial yang sudah ada (juga sebagai SN 2) dilewati', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push({ ...savedRow('AB12'), serial2: 'ZZ99' });
    const view = await ready(bridge);
    let left: StagingRow[] | null = null;
    await act(async () => {
      left = await view.result.current.absorb([legacy('AB12'), legacy('ZZ99'), legacy('CD34')]);
    });
    expect(left).toEqual([]);
    expect(view.result.current.rows.map((row) => row.serial)).toEqual(['AB12', 'CD34']);
    expect(view.result.current.rows.at(-1)?.recorder).toEqual(recorder);
  });

  test('penuh: yang tidak muat dikembalikan; gagal simpan = null', async () => {
    const bridge = createFakeBridge();
    for (let n = 1; n < SERIAL_LIMITS.tableRows; n++) bridge.draftRows.push(savedRow(`R${n}`));
    const view = await ready(bridge);
    let left: StagingRow[] | null = null;
    await act(async () => {
      left = await view.result.current.absorb([legacy('AA'), legacy('BB')]);
    });
    expect((left as StagingRow[] | null)?.map((row) => row.serial)).toEqual(['BB']);
    bridge.draft.save = async () => {
      throw new Error('disk penuh');
    };
    await act(async () => {
      left = await view.result.current.absorb([legacy('CC')]);
    });
    expect(left).toBeNull();
  });
});
