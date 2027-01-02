import type { OcrWord } from '@countrylock/ocr/assets';
import type { OcrSnapshot } from '@shared/ocr-link';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearSession, markAuthenticated } from '@/modules/auth/session';
import type { OcrEngine } from '../../ocr/ocr-engine';
import { PHONE_TARGET_KEY, RESEND_MS } from '../../use-phone-link';
import { OcrScanPage, type OcrScanPageProps } from './ocr-scan-page';

const stop = vi.fn();
const PASSWORD = 'A0B1X9K2';

const word = (text: string, x: number, y: number): OcrWord => ({
  text,
  x,
  y,
  width: text.length * 10,
  height: 20,
  confidence: 0.99,
});

const WORDS = [
  word('User:', 0, 0),
  word('admin', 60, 0),
  word('Password:', 0, 30),
  word(PASSWORD, 100, 30),
];

const SNAPSHOT: OcrSnapshot = {
  session: 'sesi-1',
  mode: 'single',
  brandId: 'brand-1',
  brandName: 'Contoh',
  format: { username: '{username|user}', password: '{password}', charset: 'upper' },
  source: 'phone',
  rows: [],
  more: 0,
};

type Command = { id: string; type: string; [key: string]: unknown };

function fakeServer() {
  const streams: { url: string; send(event: string, data?: unknown): void; aborted: boolean }[] =
    [];
  const commands: Command[] = [];
  const claim = { status: 200 };
  const phoneStream = { status: 200 };
  /** Status gagal untuk POST perintah berikutnya, sekali per entri. */
  const failures: number[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      if (url.includes('phone-stream')) {
        if (phoneStream.status !== 200) return new Response('', { status: phoneStream.status });
        let controller!: ReadableStreamDefaultController<Uint8Array>;
        const body = new ReadableStream<Uint8Array>({
          start: (c) => {
            controller = c;
          },
        });
        const stream = {
          url,
          aborted: false,
          send(event: string, data: unknown = {}) {
            controller.enqueue(
              new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          },
        };
        init?.signal?.addEventListener('abort', () => {
          stream.aborted = true;
        });
        streams.push(stream);
        stream.send('ready');
        return new Response(body);
      }
      if (url.endsWith('/computers')) {
        return json([
          { computerId: 'pc-1', name: 'PC Meja', phoneConnected: false, linkId: 'link-1' },
        ]);
      }
      if (url.endsWith('/claim')) {
        return claim.status === 200
          ? json({ computerId: 'pc-2', name: 'PC Lain', linkId: 'link-2', proof: 'bukti' })
          : json({ code: 'NOT_FOUND', detail: 'x' }, claim.status);
      }
      commands.push((JSON.parse(String(init?.body)) as { command: Command }).command);
      const failed = failures.shift();
      return failed ? json({ code: 'UNAVAILABLE' }, failed) : json(null);
    }),
  );
  return {
    streams,
    commands,
    claim,
    phoneStream,
    failures,
    stream: () => streams.at(-1) as (typeof streams)[number],
    of: (type: string) => commands.filter((command) => command.type === type),
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const track = {
    stop,
    getCapabilities: () => ({}),
    getSettings: () => ({ deviceId: 'cam-1' }),
    applyConstraints: vi.fn(async () => undefined),
  };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [track],
        getVideoTracks: () => [track],
      })),
      enumerateDevices: vi.fn(async () => []),
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  stop.mockClear();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

function renderPage(props: Partial<OcrScanPageProps> = {}) {
  const engine: OcrEngine = { recognize: vi.fn(async () => WORDS), dispose: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OcrScanPage
        createEngine={async () => engine}
        captureFrame={async () => ({ width: 640, height: 480, close() {} }) as ImageBitmap}
        frameIntervalMs={1}
        {...props}
      />
    </QueryClientProvider>,
  );
}

async function addManual(user: ReturnType<typeof userEvent.setup>, password: string) {
  await user.click(screen.getByRole('button', { name: 'Tambah' }));
  await user.type(screen.getByLabelText('Username'), 'admin');
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Simpan' }));
}

async function connect(server: ReturnType<typeof fakeServer>) {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: /PC Meja/ }));
  await waitFor(() => expect(server.streams).toHaveLength(1));
  act(() => server.stream().send('snapshot', SNAPSHOT));
  await screen.findByText(/Mode Tunggal/);
  return user;
}

function storageDump() {
  return JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
}

describe('OcrScanPage', () => {
  test('lima bacaan mengirim satu perintah add, sandi tidak disimpan', async () => {
    const server = fakeServer();
    const user = await connect(server);
    await user.click(screen.getByRole('button', { name: 'Mulai scan' }));
    await waitFor(() => expect(server.of('add')).toHaveLength(1));
    await screen.findByText('Sudah ada atau masih dikirim');
    expect(server.of('add')).toHaveLength(1);
    expect(server.of('add')[0]).toMatchObject({ username: 'admin', password: PASSWORD });
    expect(server.of('camera')[0]).toMatchObject({ open: true });
    expect(storageDump()).not.toContain(PASSWORD);

    await user.click(screen.getByRole('button', { name: 'Selesai' }));
    await waitFor(() => expect(server.of('camera').at(-1)).toMatchObject({ open: false }));
  });

  test('kamera komputer mengambil alih: kamera ponsel ditutup', async () => {
    const server = fakeServer();
    const user = await connect(server);
    await user.click(screen.getByRole('button', { name: 'Mulai scan' }));
    act(() => server.stream().send('snapshot', { ...SNAPSHOT, source: 'computer' }));
    await screen.findByText('Kamera komputer sedang dipakai.');
    await waitFor(() => expect(stop).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Ambil alih' }));
    expect(screen.getByRole('button', { name: 'Selesai' })).toBeDefined();
  });

  test('perintah belum dibalas dikirim ulang dengan id sama sesudah tersambung lagi', async () => {
    const server = fakeServer();
    const user = await connect(server);
    await user.click(screen.getByRole('button', { name: 'Tambah' }));
    await user.type(screen.getByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(server.of('add')).toHaveLength(1));
    const first = server.of('add')[0] as Command;
    expect(first.manual).toBe(true);

    act(() => server.stream().send('offline'));
    await screen.findByText(/Menyambungkan lagi/);
    // `ready` berikutnya = sambungan pulih.
    act(() => server.stream().send('ready'));
    await waitFor(() => expect(server.of('add')).toHaveLength(2));
    expect((server.of('add')[1] as Command).id).toBe(first.id);

    act(() => server.stream().send('reply', { commandId: first.id, result: 'ok' }));
    await screen.findByText('Diterima komputer');
    await new Promise((resolve) => setTimeout(resolve, RESEND_MS + 1200));
    expect(server.of('add')).toHaveLength(2);
    expect(storageDump()).not.toContain(PASSWORD);
  }, 15_000);

  test('kirim gagal: perintah sesudahnya tidak menyalip', async () => {
    const server = fakeServer();
    const user = await connect(server);
    server.failures.push(503);
    await addManual(user, 'satu');
    await waitFor(() => expect(server.of('add')).toHaveLength(1));
    await addManual(user, 'dua');
    await waitFor(() => expect(server.of('add')).toHaveLength(3), { timeout: 3_000 });
    expect(server.of('add').map((c) => c.password)).toEqual(['satu', 'satu', 'dua']);
    expect(server.of('add')[1]?.id).toBe(server.of('add')[0]?.id);
  });

  test('sesudah dibalas, stiker yang sama tidak dikirim lagi', async () => {
    const server = fakeServer();
    const user = await connect(server);
    await user.click(screen.getByRole('button', { name: 'Mulai scan' }));
    await waitFor(() => expect(server.of('add')).toHaveLength(1));
    act(() => {
      server.stream().send('snapshot', {
        ...SNAPSHOT,
        rows: [
          { id: 1, username: 'admin', password: PASSWORD, source: 'ocr-phone', state: 'waiting' },
        ],
      });
      server.stream().send('reply', { commandId: server.of('add')[0]?.id, result: 'ok' });
    });
    await screen.findByText(/· 1 antrean/);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(server.of('add')).toHaveLength(1);
  });

  test('QR komputer dipindai lalu tersambung', async () => {
    const server = fakeServer();
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    const text = `https://qc.example/ocr-scan?code=${'k'.repeat(43)}`;
    renderPage({
      createBarcodeEngine: async () => ({
        kind: 'native',
        detect: async () => [text],
        detectCodes: async () => [{ text, format: 'qr_code', box: null }],
      }),
    });
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Scan QR di layar komputer' }));
    await screen.findByText('PC Lain', undefined, { timeout: 3_000 });
    await waitFor(() => expect(server.streams).toHaveLength(1));
  });

  test('diputus komputer: bukti dibuang dan kembali ke daftar', async () => {
    const server = fakeServer();
    localStorage.setItem(
      PHONE_TARGET_KEY,
      JSON.stringify({ computerId: 'pc-2', name: 'PC Lain', proof: 'bukti' }),
    );
    renderPage();
    await waitFor(() => expect(server.streams).toHaveLength(1));
    act(() => server.stream().send('disconnected'));
    await screen.findByText(/Komputer memutus sambungan/);
    expect(localStorage.getItem(PHONE_TARGET_KEY)).toBeNull();
    expect(server.stream().aborted).toBe(true);
  });

  test('batas ponsel per akun ditulis alasannya', async () => {
    const server = fakeServer();
    server.phoneStream.status = 429;
    localStorage.setItem(PHONE_TARGET_KEY, JSON.stringify({ computerId: 'pc-2', name: 'PC Lain' }));
    renderPage();
    await screen.findByText(/Akun ini sudah dipakai di 5 ponsel/);
  });

  test('komputer tersimpan bertahan untuk akun yang sama dan hilang di akun lain', async () => {
    const server = fakeServer();
    markAuthenticated('a@contoh.test');
    await connect(server);
    cleanup();

    renderPage();
    await waitFor(() => expect(server.streams).toHaveLength(2));
    cleanup();

    markAuthenticated('b@contoh.test');
    renderPage();
    await screen.findByRole('button', { name: 'Scan QR di layar komputer' });
    expect(server.streams).toHaveLength(2);
    clearSession();
  });

  test('komputer tersimpan milik akun lain tidak ditampilkan', async () => {
    const server = fakeServer();
    localStorage.setItem(
      PHONE_TARGET_KEY,
      JSON.stringify({ computerId: 'pc-2', name: 'PC Lama', owner: 'lain@contoh.test' }),
    );
    renderPage();
    await screen.findByRole('button', { name: 'Scan QR di layar komputer' });
    expect(screen.queryByText('PC Lama')).toBeNull();
    expect(server.streams).toHaveLength(0);
  });

  test('kode dari tautan diklaim sekali lalu dibuang dari alamat', async () => {
    const server = fakeServer();
    const onCodeUsed = vi.fn();
    renderPage({ code: 'k'.repeat(43), onCodeUsed });
    await screen.findByText('PC Lain');
    expect(onCodeUsed).toHaveBeenCalledOnce();
    expect(localStorage.getItem(PHONE_TARGET_KEY)).toContain('bukti');
    await waitFor(() => expect(server.streams).toHaveLength(1));
    expect(server.stream().url).toContain('linkId=link-2');
  });

  test('klaim gagal menulis kode habis', async () => {
    const server = fakeServer();
    server.claim.status = 404;
    renderPage({ code: 'k'.repeat(43) });
    await screen.findByText('Kode habis, scan QR lagi.');
    expect(screen.getByRole('button', { name: 'Scan QR di layar komputer' })).toBeDefined();
  });

  test('linkId komputer yang dipilih diingat dan dikirim pada aliran', async () => {
    const server = fakeServer();
    await connect(server);
    expect(server.stream().url).toContain('linkId=link-1');
    expect(localStorage.getItem(PHONE_TARGET_KEY)).toContain('link-1');
  });

  test('komputer menyambung ulang: kamera ponsel dilaporkan lagi', async () => {
    const server = fakeServer();
    const user = await connect(server);
    await user.click(screen.getByRole('button', { name: 'Mulai scan' }));
    await waitFor(() => expect(server.of('camera')).toHaveLength(1));
    // Sudah dibalas, jadi bukan pengiriman ulang biasa.
    act(() =>
      server.stream().send('reply', { commandId: server.of('camera')[0]?.id, result: 'ok' }),
    );
    await screen.findAllByText('Diterima komputer');
    act(() => server.stream().send('ready'));
    act(() => server.stream().send('snapshot', SNAPSHOT));
    await waitFor(() => expect(server.of('camera')).toHaveLength(2), { timeout: 3_000 });
    expect(server.of('camera')[1]).toMatchObject({ open: true });
  });

  test('balasan stale menyebut baris yang sedang dipakai', async () => {
    const server = fakeServer();
    const user = await connect(server);
    await addManual(user, 'satu');
    await waitFor(() => expect(server.of('add')).toHaveLength(1));
    act(() =>
      server.stream().send('reply', { commandId: server.of('add')[0]?.id, result: 'stale' }),
    );
    await screen.findByText(/sedang dipakai/);
  });
});
