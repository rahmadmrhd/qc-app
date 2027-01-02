import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from '@/lib/api';
import { meQueryKey } from '@/modules/auth/queries';
import { pickLink, pickSelect } from '@/test/link-field';
import type { ImportGridProps } from './import-grid';
import { SerialImportPage } from './import-page';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: vi.fn(async () => ({ businessUnits: [] })),
}));
vi.mock('@tanstack/react-router', async () => ({
  ...(await vi.importActual<object>('@tanstack/react-router')),
  useBlocker: vi.fn(),
}));
vi.mock('@/hooks/use-stack-navigation', () => ({
  useStackNavigation: () => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn() }),
}));

// Tabel asli (canvas virtual) tidak berjalan di jsdom; tiruan ini memakai kontrak `ImportGridProps` yang sama.
vi.mock('./import-grid', () => ({
  default: ({ columns, rows, onEdit, onRole, onToggleIgnore }: ImportGridProps) => (
    <table aria-label="Tabel berkas">
      <tbody>
        <tr>
          <td>
            {columns.map((column) => (
              <button key={column.key} type="button" onClick={() => onRole(column.key, 'serial2')}>
                Jadikan SN 2: {column.title}
              </button>
            ))}
          </td>
        </tr>
        {rows.slice(0, 20).map((row) => (
          <tr key={row.key}>
            <td>
              {columns.map((column) => (
                <input
                  key={`${column.key}-${row.cells[column.key]}`}
                  aria-label={`${column.title} baris ${row.excelRow}`}
                  defaultValue={row.cells[column.key]}
                  onBlur={(event) =>
                    onEdit([{ rowKey: row.key, column: column.key, value: event.target.value }])
                  }
                />
              ))}
            </td>
            <td>{row.issue}</td>
            <td>
              <button type="button" onClick={() => onToggleIgnore(row.key, !row.ignored)}>
                {row.ignored ? 'Batal abaikan' : 'Abaikan'} baris {row.excelRow}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ),
}));

describe('SerialImportPage', () => {
  let itemRule: Record<string, unknown> = {};
  let previewFails = false;
  let holdItems = false;
  let holdPreview = false;
  beforeEach(() => {
    holdItems = false;
    holdPreview = false;
    itemRule = {};
    previewFails = false;
  });

  test('langkah 1: sumber Excel dan Google Spreadsheet saja, Lanjut tertahan sebelum ada berkas', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SerialImportPage />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: /Pilih file/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Atau tautan Google Spreadsheet')).toBeInTheDocument();
    expect(screen.queryByText(/qcsn/i)).not.toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: 'Lanjut' })) {
      expect(button).toBeDisabled();
    }
  });

  /** `preview`: jawaban `serials.importPreview` per serial (bawaan `create`); `reply`: jawaban simpan per baris. */
  async function toReview(
    sent: unknown[],
    preview: Record<string, { outcome: string; currentBuCode?: string }> = {},
    csv = 'Serial Number,Tipe\nABC1,X1\nABC2,X1\n',
    reply?: (row: { clientId: string; serial: string; sameDate?: string }) => object,
    wrongType: string[] = [],
  ) {
    vi.mocked(api).mockImplementation((async (id: string, input: unknown) => {
      if (id === 'serials.saveBatch') {
        sent.push(structuredClone(input));
        if (!reply && sent.length === 1) throw new Error('Tidak ada koneksi');
        const { rows } = input as { rows: { clientId: string; serial: string }[] };
        return {
          results: rows.map((row) => ({
            clientId: row.clientId,
            message: '',
            ...(reply ? reply(row) : { result: 'created' }),
          })),
        };
      }
      if (id === 'serials.importPreview') {
        if (holdPreview) return new Promise(() => {});
        if (previewFails) throw new Error('Tidak ada koneksi');
        const { rows } = input as { rows: { serial: string }[] };
        return { rows: rows.map((row) => preview[row.serial] ?? { outcome: 'create' }) };
      }
      if (id === 'arrivals.checkSerials') {
        return (input as { items: { serial: string }[] }).items.map(({ serial }) =>
          wrongType.includes(serial) ? { ok: false, message: 'Tipe seharusnya Y' } : { ok: true },
        );
      }
      if (id === 'serials.typeCheck') {
        const x1 = { itemId: 'i1', label: 'X1', model: 'X1', serialCount: 1, canRename: false };
        return {
          types: (input as { types: string[] }).types.map((text) => ({
            text,
            status: text === 'X1' ? 'match' : 'missing',
            items: [x1],
          })),
        };
      }
      if (id === 'serials.itemOptions') {
        if (holdItems) return new Promise(() => {});
        return { items: [{ id: 'i1', label: 'X1', model: 'X1', ...itemRule }] };
      }
      return {
        businessUnits: [
          { id: 'b1', code: 'BU', name: 'Satu' },
          { id: 'b2', code: 'LAIN', name: 'Dua' },
        ],
        locations: [{ id: 'l1', code: 'L1', name: 'Gudang' }],
      };
    }) as typeof api);
    const user = userEvent.setup();
    const client = new QueryClient();
    client.setQueryData(meQueryKey, {
      email: 'a@b.c',
      permissions: { serial: 'edit' },
      locations: [],
      businessUnits: [],
    });
    const { container } = render(
      <QueryClientProvider client={client}>
        <SerialImportPage />
      </QueryClientProvider>,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File([csv], 'sn.csv'));
    const next = () => screen.getAllByRole('button', { name: 'Lanjut' })[0] as HTMLElement;
    await vi.waitFor(() => expect(next()).toBeEnabled(), { timeout: 20_000 });
    await user.click(next());
    await pickLink(screen, /Business Unit/, /Satu/);
    await pickLink(screen, /Lokasi/, /Gudang/);
    return user;
  }

  const save = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    const button = () => screen.getAllByRole('button', { name })[0] as HTMLElement;
    await vi.waitFor(() => expect(button()).toBeEnabled(), { timeout: 10_000 });
    await user.click(button());
  };

  test('kirim ulang setelah gagal memakai isi dan clientId yang sama', async () => {
    const sent: unknown[] = [];
    const user = await toReview(sent);
    await save(user, /^Simpan 2 baris/);
    await save(user, /^Coba lagi/);
    await vi.waitFor(() => expect(screen.getAllByText('Tersimpan')).toHaveLength(2));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  }, 60_000);

  const text = (value: string | RegExp) =>
    vi.waitFor(() => expect(screen.getByText(value)).toBeInTheDocument());

  test('ringkasan menghitung tiap nasib baris; yang dilewati tidak dikirim', async () => {
    const sent: unknown[] = [];
    const csv = `Serial Number,Tipe\n${['N1', 'R1', 'M1', 'U1', 'H1', 'S1', 'C1'].map((n) => `${n},X1`).join('\n')}\n`;
    const user = await toReview(
      sent,
      {
        R1: { outcome: 'revive' },
        M1: { outcome: 'move', currentBuCode: 'GDG' },
        U1: { outcome: 'recheck' },
        H1: { outcome: 'history', currentBuCode: 'GDG' },
        S1: { outcome: 'skip' },
        C1: { outcome: 'refuse-case' },
      },
      csv,
      () => ({ result: 'created' }),
    );
    await text('2 baru, 1 pindah BU, 1 diperbarui, 1 hanya masuk riwayat, 1 dilewati');
    await text('0 tipe dan 1 serial belum diselesaikan.');
    expect(screen.getByText('Pindah dari BU GDG')).toBeInTheDocument();
    expect(screen.getByText('Hanya masuk riwayat')).toBeInTheDocument();
    expect(screen.getByText('Dilewati: sudah tercatat')).toBeInTheDocument();
    expect(screen.getByText('Ditolak: laporan rusaknya masih terbuka')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Simpan/ })[0]).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Abaikan serial C1' }));
    await text('2 baru, 1 pindah BU, 1 diperbarui, 1 hanya masuk riwayat, 1 dilewati, 1 diabaikan');
    await save(user, /^Simpan 5 baris/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ mode: 'import' });
    expect((sent[0] as { rows: { serial: string }[] }).rows.map((row) => row.serial)).toEqual([
      'N1',
      'R1',
      'M1',
      'U1',
      'H1',
    ]);
  }, 60_000);

  test('tanggal sama: Mulai tertahan sampai dipilih; pilihan massal lalu satu baris ditimpa', async () => {
    const sent: unknown[] = [];
    const choose = { outcome: 'choose', currentBuCode: 'GDG' };
    const user = await toReview(sent, { ABC1: choose, ABC2: choose }, undefined, () => ({
      result: 'rechecked',
    }));
    await text('Pilih BU untuk 2 serial bertanggal sama.');
    expect(screen.getAllByRole('button', { name: /^Simpan/ })[0]).toBeDisabled();
    await pickSelect(screen, 'Serial bertanggal sama', /^Pindah ke/);
    await pickSelect(screen, 'BU untuk ABC2', 'Tetap di GDG');
    await text(/0 baru, 1 pindah BU, 0 diperbarui, 1 hanya masuk riwayat/);
    await save(user, /^Simpan 2 baris/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      rows: [
        { serial: 'ABC1', sameDate: 'move' },
        { serial: 'ABC2', sameDate: 'keep' },
      ],
    });
  }, 60_000);

  test('mengganti BU impor menghapus pilihan tanggal sama', async () => {
    await toReview([], { ABC1: { outcome: 'choose', currentBuCode: 'GDG' } });
    // Tunggu pratinjau: pilihan massal baru ada sesudah jawabannya datang.
    await text('Pilih BU untuk 1 serial bertanggal sama.');
    await pickSelect(screen, 'Serial bertanggal sama', 'Tetap di BU sekarang');
    await vi.waitFor(() => expect(screen.queryByText(/^Pilih BU untuk/)).not.toBeInTheDocument());
    await pickLink(screen, /Business Unit/, /LAIN/);
    await text('Pilih BU untuk 1 serial bertanggal sama.');
  }, 60_000);

  test('kiriman diurutkan dari tanggal terbaru; baris lama serial yang sama hanya riwayat', async () => {
    const sent: unknown[] = [];
    const user = await toReview(
      sent,
      {},
      'Serial Number,Tipe,Tanggal\nDUA,X1,2026-01-05\nSATU,X1,2026-02-01\nDUA,X1,2026-03-10\n',
      () => ({ result: 'created' }),
    );
    await text('2 baru, 0 pindah BU, 0 diperbarui, 1 hanya masuk riwayat, 0 dilewati');
    await save(user, /^Simpan 3 baris/);
    // Satu permintaan tidak memuat dua baris serial yang sama.
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(
      (sent as { rows: { testDate: string }[] }[]).map((request) =>
        request.rows.map((row) => row.testDate),
      ),
    ).toEqual([['2026-03-10', '2026-02-01'], ['2026-01-05']]);
  }, 60_000);

  test('keadaan berubah sejak pratinjau: alasan server tampil di barisnya; tanggal sama dapat dipilih lalu dikirim ulang', async () => {
    const sent: unknown[] = [];
    const user = await toReview(sent, {}, undefined, (row) => {
      if (row.serial === 'ABC2') return { result: 'duplicate', message: 'Sudah tercatat' };
      return row.sameDate
        ? { result: 'rechecked' }
        : { result: 'invalid', message: 'Tanggal catat sama dengan BU GDG; pilih BU saat ini' };
    });
    await save(user, /^Simpan 2 baris/);
    await text('Dilewati: Sudah tercatat');
    await text('Tanggal catat sama dengan BU GDG; pilih BU saat ini');
    // Belum selesai: masih ada yang menunggu pilihan.
    await text('Pilih BU untuk 1 serial bertanggal sama.');
    expect(screen.queryByRole('button', { name: 'Selesai' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Coba lagi/ })[0]).toBeDisabled();
    await pickSelect(screen, 'BU untuk ABC1', /^Pindah ke/);
    await save(user, /^Coba lagi/);
    await text('Tersimpan (data lama diperbarui)');
    expect(sent).toHaveLength(2);
    const [first, second] = sent as { rows: { clientId: string; sameDate?: string }[] }[];
    expect(second?.rows).toEqual([{ ...first?.rows[0], sameDate: 'move' }]);
  }, 60_000);

  test('dipilih tetap sesudah ditolak server: hasilnya ditulis masuk riwayat', async () => {
    const user = await toReview([], {}, 'Serial Number,Tipe\nABC1,X1\n', (row) =>
      row.sameDate
        ? { result: 'rechecked' }
        : { result: 'invalid', message: 'Tanggal catat sama dengan BU GDG; pilih BU saat ini' },
    );
    await save(user, /^Simpan 1 baris/);
    await pickSelect(screen, 'BU untuk ABC1', /^Tetap di/);
    await save(user, /^Coba lagi/);
    await text('Tersimpan (masuk riwayat)');
  }, 60_000);

  test('gerbang Barang Masuk tidak menolak baris yang hanya masuk riwayat atau sudah tercatat', async () => {
    const sent: unknown[] = [];
    const user = await toReview(
      sent,
      { ABC1: { outcome: 'history' }, ABC2: { outcome: 'create' }, ABC3: { outcome: 'skip' } },
      'Serial Number,Tipe\nABC1,X1\nABC2,X1\nABC3,X1\n',
      () => ({ result: 'created' }),
      ['ABC1', 'ABC2', 'ABC3'],
    );
    await text('0 baru, 0 pindah BU, 0 diperbarui, 1 hanya masuk riwayat, 1 dilewati');
    await text('Ditolak: Tipe seharusnya Y');
    await user.click(screen.getByRole('button', { name: 'Abaikan serial ABC2' }));
    await text('Dilewati: sudah tercatat');
    await save(user, /^Simpan 1 baris/);
    await text('Tersimpan (masuk riwayat)');
    expect(sent).toMatchObject([{ rows: [{ serial: 'ABC1' }] }]);
  }, 60_000);

  test('baris yang mungkin ditolak dengan nomor sama tidak dipratinjau dalam satu permintaan', async () => {
    await toReview(
      [],
      {},
      'Serial Number,Tipe,Tanggal\nDUA,X1,2026-01-05\nDUA,X1,2026-03-10\nSATU,X1,2026-02-01\n',
      undefined,
      ['DUA', 'SATU'],
    );
    await text(/^0 baru|^2 baru/);
    const requests = vi
      .mocked(api)
      .mock.calls.filter(([id]) => id === 'serials.importPreview')
      .map(([, input]) => (input as { rows: { serial: string }[] }).rows.map((row) => row.serial));
    expect(requests.flat().sort()).toEqual(['DUA', 'DUA', 'SATU']);
    for (const serials of requests) expect(new Set(serials).size).toBe(serials.length);
  }, 60_000);

  const previewed = () =>
    vi.mocked(api).mock.calls.filter(([id]) => id === 'serials.importPreview');

  test('Tipe wajib foto atau berform QC tetap bisa diimpor', async () => {
    itemRule = { proofRequired: true, qcForm: {} };
    const sent: unknown[] = [];
    const user = await toReview(sent, {}, undefined, () => ({ result: 'created' }));
    await text(/^2 baru/);
    await save(user, /^Simpan 2 baris/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
  }, 60_000);

  test('Tipe dua nomor: SN 2 diisi di barisnya, baru diperiksa saat Enter, lalu ikut dikirim', async () => {
    itemRule = { serialCount: 2 };
    vi.mocked(api).mockClear();
    const sent: unknown[] = [];
    const user = await toReview(sent, { ABC2: { outcome: 'history' } }, undefined, () => ({
      result: 'created',
    }));
    const input = (serial: string) => screen.getByRole('textbox', { name: `SN 2 untuk ${serial}` });
    await text('0 tipe dan 2 serial belum diselesaikan.');
    await vi.waitFor(() => expect(input('ABC2')).toBeInTheDocument());
    expect(screen.getAllByText('SN 2 kosong: isi atau abaikan')).toHaveLength(2);
    const before = previewed().length;
    await user.type(input('ABC1'), 'aa:bb:cc:dd:ee:ff');
    expect(previewed()).toHaveLength(before);
    await user.keyboard('{Enter}');
    await text('AABBCCDDEEFF');
    await text('SN 2 diisi');
    await text(/^1 baru, /);
    expect(previewed().length).toBeGreaterThan(before);
    expect(sent).toHaveLength(0);
    await user.type(input('ABC2'), 'abc1');
    await user.tab();
    await text('SN 2 sudah dipakai baris lain di berkas');
    await user.clear(input('ABC2'));
    await user.type(input('ABC2'), 'zz2');
    await user.tab();
    await text(/1 hanya masuk riwayat, 0 dilewati/);
    await save(user, /^Simpan 2 baris/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      rows: [
        { serial: 'ABC1', serial2: 'AABBCCDDEEFF' },
        { serial: 'ABC2', serial2: 'ZZ2' },
      ],
    });
    expect(screen.queryByRole('textbox', { name: /^SN 2 untuk/ })).not.toBeInTheDocument();
  }, 60_000);

  test('galat sementara pada baris terbaru menahan baris lama serial yang sama', async () => {
    const sent: unknown[] = [];
    let attempts = 0;
    const user = await toReview(
      sent,
      {},
      'Serial Number,Tipe,Tanggal\nDUA,X1,2026-01-05\nDUA,X1,2026-03-10\n',
      () =>
        attempts++ === 0 ? { result: 'error', message: 'Coba lagi nanti' } : { result: 'created' },
    );
    await save(user, /^Simpan 2 baris/);
    await text('Coba lagi nanti');
    expect(sent).toHaveLength(1);
    expect((sent[0] as { rows: unknown[] }).rows).toMatchObject([{ testDate: '2026-03-10' }]);
    await save(user, /^Coba lagi/);
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(
      (sent as { rows: { testDate: string }[] }[]).map((request) =>
        request.rows.map((row) => row.testDate),
      ),
    ).toEqual([['2026-03-10'], ['2026-03-10'], ['2026-01-05']]);
  }, 60_000);

  test('hanya 100 baris dirender; baris bermasalah didahulukan', async () => {
    const lines = Array.from({ length: 101 }, (_, i) => (i === 100 ? 'ABC1,X1' : `N${i},X1`));
    await toReview([], { ABC1: { outcome: 'skip' } }, `Serial Number,Tipe\n${lines.join('\n')}\n`);
    await text('Dilewati: sudah tercatat');
    expect(screen.getByText('100 dari 101 baris ditampilkan')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Muat lebih banyak' }));
    expect(screen.queryByText(/baris ditampilkan/)).not.toBeInTheDocument();
  }, 60_000);

  test('berkas lebih dari 10.000 baris ditolak di langkah 1', async () => {
    const lines = Array.from({ length: 10_001 }, (_, i) => `N${i},X1`);
    await expect(toReview([], {}, `Serial Number,Tipe\n${lines.join('\n')}\n`)).rejects.toThrow();
    expect(screen.getByText(/maksimal 10000 per impor/)).toBeInTheDocument();
  }, 60_000);

  const pairCsv = (count: number) =>
    `Serial Number,Tipe\n${Array.from({ length: count }, (_, i) => `N${i},X1`).join('\n')}\n`;

  test('mengisi SN 2 satu baris pada 600 baris hanya meminta ulang satu potongan', async () => {
    itemRule = { serialCount: 2 };
    vi.mocked(api).mockClear();
    const user = await toReview([], {}, pairCsv(600));
    await text('0 tipe dan 600 serial belum diselesaikan.');
    await vi.waitFor(() => expect(previewed()).toHaveLength(3), { timeout: 10_000 });
    await user.type(screen.getByRole('textbox', { name: 'SN 2 untuk N0' }), 'ZZ0{Enter}');
    await text('0 tipe dan 599 serial belum diselesaikan.');
    // Gerbang Barang Masuk berjeda 300 ms; sesudahnya tak boleh ada permintaan susulan.
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(previewed()).toHaveLength(4);
    // Ganti BU tetap memeriksa ulang semuanya.
    await pickLink(screen, /Business Unit/, /Dua/);
    await vi.waitFor(() => expect(previewed()).toHaveLength(7));
  }, 120_000);

  test('Tipe dua nomor tanpa SN 2 yang sudah tercatat: dilewati, tanpa kolom isian', async () => {
    itemRule = { serialCount: 2 };
    const sent: unknown[] = [];
    const user = await toReview(sent, { ABC1: { outcome: 'skip' } }, undefined, () => ({
      result: 'created',
    }));
    await text('Dilewati: sudah tercatat');
    expect(screen.queryByRole('textbox', { name: 'SN 2 untuk ABC1' })).not.toBeInTheDocument();
    expect(screen.getAllByText('SN 2 kosong: isi atau abaikan')).toHaveLength(1);
    await user.type(screen.getByRole('textbox', { name: 'SN 2 untuk ABC2' }), 'ZZ2{Enter}');
    await save(user, /^Simpan 1 baris/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect((sent[0] as { rows: { serial: string }[] }).rows.map((row) => row.serial)).toEqual([
      'ABC2',
    ]);
  }, 60_000);

  test('pratinjau gagal: kolom SN 2 tetap tampil pada Tipe dua nomor', async () => {
    itemRule = { serialCount: 2 };
    previewFails = true;
    await toReview([]);
    await vi.waitFor(
      () => expect(screen.getAllByRole('textbox', { name: /^SN 2 untuk/ })).toHaveLength(2),
      { timeout: 10_000 },
    );
  }, 60_000);

  test('kembali ke langkah 1 lalu Lanjut memeriksa ulang data tersimpan', async () => {
    vi.mocked(api).mockClear();
    const user = await toReview([]);
    await text(/^2 baru/);
    expect(previewed()).toHaveLength(1);
    await user.click(screen.getAllByRole('button', { name: /Kembali/ })[0] as HTMLElement);
    await user.click(screen.getAllByRole('button', { name: 'Lanjut' })[0] as HTMLElement);
    await vi.waitFor(() => expect(previewed()).toHaveLength(2));
  }, 60_000);

  const BAD_CSV = 'Serial Number,Tipe\nABC1,X1\nA/B,X1\nC/D,X1\n,X1\n';

  async function toFile(csv = BAD_CSV) {
    const user = userEvent.setup();
    const client = new QueryClient();
    client.setQueryData(meQueryKey, {
      email: 'a@b.c',
      permissions: { serial: 'edit' },
      locations: [],
      businessUnits: [],
    });
    const { container } = render(
      <QueryClientProvider client={client}>
        <SerialImportPage />
      </QueryClientProvider>,
    );
    const input = () => container.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input(), new File([csv], 'sn.csv'));
    await screen.findByRole('table', { name: 'Tabel berkas' }, { timeout: 20_000 });
    return { user, input };
  }
  const nextButton = () => screen.getAllByRole('button', { name: 'Lanjut' })[0] as HTMLElement;
  const ready = () => vi.waitFor(() => expect(nextButton()).toBeEnabled(), { timeout: 10_000 });
  const cell = (row: number) => screen.getByLabelText(`Serial Number baris ${row}`);
  async function edit(user: ReturnType<typeof userEvent.setup>, row: number, value: string) {
    await user.clear(cell(row));
    await user.type(cell(row), value);
    await user.tab();
  }

  test('langkah 1: Lanjut tertahan sampai tiap baris bermasalah diperbaiki atau diabaikan', async () => {
    const { user } = await toFile();
    await text('2 baris bermasalah belum diperbaiki atau diabaikan.');
    expect(nextButton()).toBeDisabled();
    // Jumlah masalah tampil di tab; baris tanpa serial tidak dihitung.
    expect(screen.getByRole('button', { name: /4 baris.*2 masalah/ })).toBeInTheDocument();
    await edit(user, 3, 'FIX1');
    await text('1 baris bermasalah belum diperbaiki atau diabaikan.');
    await user.click(screen.getByRole('button', { name: 'Abaikan baris 4' }));
    await ready();
    expect(screen.queryByText(/belum diperbaiki atau diabaikan/)).not.toBeInTheDocument();
  }, 60_000);

  test('Abaikan per jenis masalah, dan keputusan bertahan sesudah Kembali', async () => {
    const { user } = await toFile();
    await user.click(
      await screen.findByRole('button', { name: 'Abaikan 2: dua nomor dalam satu sel' }),
    );
    await ready();
    await user.click(nextButton());
    await user.click(screen.getAllByRole('button', { name: /Kembali/ })[0] as HTMLElement);
    expect(await screen.findByRole('button', { name: 'Batal abaikan baris 3' })).toBeVisible();
    await ready();
  }, 60_000);

  test('Pakai apa adanya per jenis membuat baris dua nomor ikut diimpor', async () => {
    const { user } = await toFile();
    await user.click(
      await screen.findByRole('button', { name: 'Pakai apa adanya 2: dua nomor dalam satu sel' }),
    );
    await ready();
    await text('3 baris dibaca');
  }, 60_000);

  test('Hanya bermasalah: baris yang baru diperbaiki tidak hilang', async () => {
    const { user } = await toFile();
    await text('2 baris bermasalah');
    await user.click(screen.getByRole('checkbox', { name: 'Hanya bermasalah' }));
    expect(screen.queryByLabelText('Serial Number baris 2')).not.toBeInTheDocument();
    await edit(user, 3, 'FIX1');
    await text('1 baris bermasalah');
    expect(cell(3)).toHaveValue('FIX1');
  }, 60_000);

  test('mengubah centang judul kolom atau berkas saat ada edit meminta konfirmasi', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { user, input } = await toFile();
    const header = () => screen.getByRole('checkbox', { name: 'Baris pertama adalah judul kolom' });
    await edit(user, 3, 'FIX1');
    await user.click(header());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(header()).toBeChecked();
    await user.upload(input(), new File(['Serial Number\nLAIN1\n'], 'lain.csv'));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(cell(3)).toHaveValue('FIX1');
    confirm.mockReturnValue(true);
    await user.click(header());
    expect(header()).not.toBeChecked();
    // Tanpa judul kolom, nama kolom menjadi "Kolom A".
    expect(screen.getByLabelText('Kolom A baris 3')).toHaveValue('A/B');
    confirm.mockRestore();
  }, 60_000);

  test('Tipe tak dikenal: memilih saran menjadi Dipetakan, Lepas mengembalikannya', async () => {
    const user = await toReview([], {}, 'Serial Number,Tipe\nABC1,Y9\n');
    await text('Belum ada');
    await user.click(screen.getByRole('button', { name: 'X1' }));
    await text(/^Dipetakan ke /);
    await text(/^1 baru/);
    await user.click(screen.getByRole('button', { name: 'Lepas Y9' }));
    await text('Belum ada');
    await user.click(screen.getByRole('button', { name: 'Abaikan Y9' }));
    await vi.waitFor(() => expect(screen.getAllByText('Diabaikan').length).toBeGreaterThan(1));
    await user.click(screen.getByRole('button', { name: 'Batal abaikan Y9' }));
    await text('Belum ada');
  }, 60_000);

  test('memilih saran tidak melepas kartu tipe selagi data Tipe dimuat', async () => {
    const user = await toReview([], {}, 'Serial Number,Tipe\nABC1,Y9\n');
    await text('Belum ada');
    const card = screen.getByRole('region', { name: 'Pemeriksaan tipe' });
    holdItems = true;
    await user.click(screen.getByRole('button', { name: 'X1' }));
    await text(/^Dipetakan ke /);
    expect(card).toBeInTheDocument();
    expect(screen.queryByText('Mencocokkan tipe…')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Simpan/ })[0]).toBeDisabled();
  }, 60_000);

  test('Stiker per Tipe tidak hilang selagi pratinjau diperiksa ulang', async () => {
    const user = await toReview([], {}, 'Serial Number,Tipe\nABC1,Y9\nABC2,X1\n');
    await text('Belum ada');
    await pickSelect(screen, /Stiker/, /Tempel stiker/);
    await text('Stiker per Tipe');
    holdPreview = true;
    await user.click(screen.getByRole('button', { name: 'X1' }));
    await text(/^Dipetakan ke /);
    expect(screen.getByText('Stiker per Tipe')).toBeInTheDocument();
  }, 60_000);

  test('"(tanpa tipe)" tampil hanya saat ada baris tanpa tipe dan Tipe default kosong', async () => {
    const user = await toReview([], {}, 'Serial Number,Tipe\nABC1,X1\nABC2,\n');
    await text('(tanpa tipe)');
    await user.click(
      screen.getByRole('button', { name: 'Pilih tipe yang ada untuk (tanpa tipe)' }),
    );
    await pickLink(screen, /Tipe di sistem/, /X1/);
    await user.click(screen.getByRole('button', { name: 'Petakan' }));
    await vi.waitFor(() => expect(screen.queryByText('(tanpa tipe)')).not.toBeInTheDocument());
    expect(user).toBeDefined();
  }, 60_000);

  const back = () => screen.getAllByRole('button', { name: /Kembali/ })[0] as HTMLElement;
  const asked = (id: string, field: 'rows' | 'types') =>
    vi
      .mocked(api)
      .mock.calls.filter(([called]) => called === id)
      .map(([, input]) => (input as unknown as Record<string, unknown[]>)[field] as unknown[]);

  test('mengisi Tipe default membatalkan Abaikan "(tanpa tipe)"', async () => {
    const user = await toReview([], {}, 'Serial Number,Tipe\nABC1,X1\nABC2,\n');
    await user.click(await screen.findByRole('button', { name: 'Abaikan (tanpa tipe)' }));
    await text(/1 diabaikan/);
    await pickLink(screen, /Tipe \(baris tanpa tipe/, /X1/);
    await text(/^2 baru/);
    expect(screen.queryByText(/1 diabaikan/)).not.toBeInTheDocument();
  }, 60_000);

  test('peran kolom yang berubah membuang keputusan baris itu', async () => {
    itemRule = { serialCount: 2 };
    const user = await toReview([], {}, 'Serial Number,Tipe,Kode\nABC1,X1,ASLI2\n');
    await user.type(await screen.findByLabelText('SN 2 untuk ABC1'), 'KETIK2{Enter}');
    await text('KETIK2');
    await user.click(back());
    await user.click(screen.getByRole('button', { name: 'Jadikan SN 2: Kode' }));
    await ready();
    await user.click(nextButton());
    await text('ASLI2');
    expect(screen.queryByText('KETIK2')).not.toBeInTheDocument();
  }, 60_000);

  test('SN 2 tidak sah yang diabaikan dan baris tanpa Tipe tidak dikirim ke pratinjau', async () => {
    const long = 'L'.repeat(70);
    await toReview(
      [],
      {},
      `Serial Number,Tipe,Serial Number 2\nABC1,X1,${long}\nABC2,Y9,${long}\n`,
    );
    await text(/^1 baru/);
    const serials = asked('serials.importPreview', 'rows')
      .flat()
      .map((row) => (row as { serial: string }).serial);
    expect(serials).toEqual(['ABC1']);
  }, 60_000);

  test('teks Tipe lebih dari 200 karakter tidak dikirim dan dianggap belum ada', async () => {
    const long = 'P'.repeat(201);
    await toReview([], {}, `Serial Number,Tipe\nABC1,X1\nABC2,${long}\n`);
    await text('Belum ada');
    expect(asked('serials.typeCheck', 'types').flat()).toEqual(['X1']);
  }, 60_000);

  test('ringkasan akhir ikut menghitung baris yang diabaikan di langkah 1', async () => {
    const sent: unknown[] = [];
    const user = await toReview(sent, {}, 'Serial Number,Tipe\nABC1,X1\nABC2,X1\n', () => ({
      result: 'created',
    }));
    await user.click(back());
    await user.click(screen.getByRole('button', { name: 'Abaikan baris 3' }));
    await ready();
    await user.click(nextButton());
    await save(user, /^Simpan 1 baris/);
    await text('1 tersimpan, 1 diabaikan, 0 ditolak, 0 dilewati, 0 belum terkirim');
  }, 60_000);

  test('mengabaikan satu serial hanya meminta ulang satu potongan pratinjau', async () => {
    const serials = Array.from({ length: 450 }, (_, at) => `S${String(at).padStart(4, '0')}`);
    const user = await toReview(
      [],
      {},
      `Serial Number,Tipe\n${serials.map((n) => `${n},X1`).join('\n')}\n`,
    );
    await text(/^450 baru/);
    const before = asked('serials.importPreview', 'rows').length;
    await user.click(screen.getByRole('button', { name: 'Abaikan serial S0000' }));
    await text(/^449 baru/);
    expect(asked('serials.importPreview', 'rows')).toHaveLength(before + 1);
  }, 120_000);

  test('keluar dari sel berisi baris baru tanpa mengubahnya bukan suntingan', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { user } = await toFile('Serial Number,Tipe,Catatan\nABC1,X1,"satu\ndua"\n');
    await user.click(screen.getByLabelText('Catatan baris 2'));
    await user.tab();
    await user.click(screen.getByRole('checkbox', { name: 'Baris pertama adalah judul kolom' }));
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  }, 60_000);

  test('Abaikan yang batal karena sel disunting atau peran kolom diganti diberi tahu', async () => {
    const info = vi.spyOn(toast, 'info');
    const { user } = await toFile('Serial Number,Tipe,Kode\nABC1,X1,K1\nABC2,X1,K2\n');
    await user.click(screen.getByRole('button', { name: 'Abaikan baris 3' }));
    await edit(user, 3, 'FIX2');
    expect(info).toHaveBeenLastCalledWith('1 baris tidak lagi diabaikan');
    info.mockClear();
    await user.click(screen.getByRole('button', { name: 'Abaikan baris 3' }));
    await user.click(screen.getByRole('button', { name: 'Jadikan SN 2: Serial Number' }));
    // SN 1 kosong: nomor pengenal tetap sama, jadi Abaikan bertahan.
    expect(info).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Jadikan SN 2: Kode' }));
    expect(info).toHaveBeenLastCalledWith('1 baris tidak lagi diabaikan');
    info.mockRestore();
  }, 60_000);

  test('Abaikan di langkah 2 yang batal karena sel disunting diberi tahu', async () => {
    const info = vi.spyOn(toast, 'info');
    const user = await toReview([], {}, 'Serial Number,Tipe,Catatan\nABC1,X1,a\nABC2,X1,b\n');
    await user.click(await screen.findByRole('button', { name: 'Abaikan serial ABC2' }));
    await user.click(back());
    // Diabaikan di kedua langkah tetap satu baris.
    await user.click(screen.getByRole('button', { name: 'Abaikan baris 3' }));
    await user.clear(screen.getByLabelText('Catatan baris 3'));
    await user.type(screen.getByLabelText('Catatan baris 3'), 'ubah');
    await user.tab();
    expect(info).toHaveBeenLastCalledWith('1 baris tidak lagi diabaikan');
    info.mockRestore();
  }, 60_000);

  test('memetakan SN 2 tidak membatalkan Abaikan', async () => {
    const { user } = await toFile('Serial Number,Tipe,Kode\nABC1,X1,K1\nABC2,X1,K2\n');
    await user.click(screen.getByRole('button', { name: 'Abaikan baris 3' }));
    expect(screen.getByRole('button', { name: 'Batal abaikan baris 3' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Jadikan SN 2: Kode' }));
    expect(screen.getByRole('button', { name: 'Batal abaikan baris 3' })).toBeInTheDocument();
  }, 60_000);

  test('memperbaiki satu baris tidak menghapus pilihan BU baris lain', async () => {
    const other = { outcome: 'choose', currentBuCode: 'GDG' };
    const user = await toReview([], { ABC1: other }, 'Serial Number,Tipe\nABC1,X1\nABC2,X1\n');
    await screen.findByRole('combobox', { name: 'BU untuk ABC1' }, { timeout: 10_000 });
    await pickSelect(screen, 'BU untuk ABC1', /Tetap di GDG/);
    await user.click(back());
    await user.clear(cell(3));
    await user.type(cell(3), 'ABC3');
    await user.tab();
    await ready();
    await user.click(nextButton());
    await vi.waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'BU untuk ABC1' })).toHaveValue('Tetap di GDG'),
    );
  }, 60_000);

  test('nomor yang tidak sah tidak dikirim ke cek Barang Masuk', async () => {
    itemRule = { serialCount: 2 };
    await toReview([], {}, `Serial Number,Tipe,Serial Number 2\nABC1,X1,${'L'.repeat(70)}\n`);
    await text(/belum diselesaikan/);
    await vi.waitFor(() =>
      expect(vi.mocked(api).mock.calls.some(([id]) => id === 'arrivals.checkSerials')).toBe(true),
    );
    const checked = vi
      .mocked(api)
      .mock.calls.filter(([id]) => id === 'arrivals.checkSerials')
      .flatMap(([, input]) => (input as { items: { serial: string }[] }).items)
      .map((item) => item.serial);
    expect([...new Set(checked)]).toEqual(['ABC1']);
  }, 60_000);

  const TWO_COLUMNS = 'Serial Number,Tipe,Serial Number 2\n';

  test('Abaikan massal: baris diabaikan tidak dikirim, juga saat diulang', async () => {
    itemRule = { serialCount: 2 };
    const sent: unknown[] = [];
    const user = await toReview(sent, {}, `${TWO_COLUMNS}ABC1,X1,M1\nABC2,X1,\nABC3,X1,\n`);
    await text('0 tipe dan 2 serial belum diselesaikan.');
    await user.click(screen.getByRole('button', { name: 'Abaikan 2: SN 2 kosong' }));
    await save(user, /^Simpan 1 baris/);
    await save(user, /^Coba lagi/);
    await text('1 tersimpan, 2 diabaikan, 0 ditolak, 0 dilewati, 0 belum terkirim');
    expect(sent[1]).toEqual(sent[0]);
    expect((sent[0] as { rows: { serial: string }[] }).rows.map((row) => row.serial)).toEqual([
      'ABC1',
    ]);
  }, 60_000);

  test('Tipe satu nomor: MAC di SN 1 dan SN 2 yang sudah tercatat harus diputuskan', async () => {
    const sent: unknown[] = [];
    const user = await toReview(
      sent,
      { OLD2: { outcome: 'skip' } },
      `${TWO_COLUMNS}aa:bb:cc:dd:ee:01,X1,SNX1\nABC2,X1,OLD2\n`,
      () => ({ result: 'created' }),
    );
    await text('SN 1 berbentuk MAC: tukar atau pakai apa adanya');
    await text('SN 2 yang diabaikan sudah tercatat');
    await text('0 tipe dan 2 serial belum diselesaikan.');
    await user.click(screen.getByRole('button', { name: 'Tukar 1' }));
    await text('Ditukar');
    await user.click(screen.getByRole('button', { name: 'Tetap simpan 1' }));
    await text('Tetap simpan');
    await save(user, /^Simpan 2 baris/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const rows = (sent[0] as { rows: { serial: string; serial2?: string }[] }).rows;
    expect(rows.map((row) => [row.serial, row.serial2])).toEqual([
      ['SNX1', undefined],
      ['ABC2', undefined],
    ]);
  }, 60_000);
});
