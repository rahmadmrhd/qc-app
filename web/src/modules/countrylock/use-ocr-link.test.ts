import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createFakeBridge } from './fake-bridge';
import { fakeOcrServer } from './test-ocr-server';
import { type UseOcrLinkOptions, useOcrLink } from './use-ocr-link';

afterEach(() => vi.unstubAllGlobals());

const SECRET = 'Rahasia-Uji-9';

function options(patch: Partial<UseOcrLinkOptions> = {}): UseOcrLinkOptions {
  return {
    bridge: createFakeBridge(),
    enabled: true,
    snapshot: {
      mode: 'single',
      brandId: 'b1',
      brandName: 'Merk',
      format: { username: 'admin', password: '{password}', charset: 'upper' },
      source: 'phone',
      rows: [],
    },
    addScan: vi.fn(async () => 'added' as const),
    add: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    onFormat: vi.fn(),
    onCamera: vi.fn(),
    ...patch,
  };
}

const row = (id: number) => ({
  id,
  username: 'op',
  password: `${SECRET}-${id}`,
  source: 'ocr-phone' as const,
  state: 'waiting' as const,
});

const add = {
  id: 'c1',
  type: 'add',
  username: 'op',
  password: SECRET,
  seen: [],
  charset: 'upper',
  picked: false,
};

async function mount(initial: UseOcrLinkOptions) {
  const server = fakeOcrServer();
  const view = renderHook((props: UseOcrLinkOptions) => useOcrLink(props), {
    initialProps: initial,
  });
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  return { server, ...view };
}

describe('useOcrLink', () => {
  test('ditolak batas komputer: limited, lalu pulih saat tempat tersedia', async () => {
    const server = fakeOcrServer();
    server.failures['computer-stream'] = [429];
    const initial = options();
    const { result } = renderHook(() => useOcrLink(initial));
    await waitFor(() => expect(result.current.limited).toBe(true));
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true), { timeout: 3_000 });
    expect(result.current.limited).toBe(false);
  });

  test('ketikan manual ponsel masuk sebagai entri manual, bukan scan', async () => {
    const initial = options();
    const { server } = await mount(initial);
    server.stream().send('command', { ...add, id: 'm1', manual: true });
    await waitFor(() => expect(server.of('replies')).toHaveLength(1));
    expect(initial.add).toHaveBeenCalledWith({ username: 'op', password: SECRET });
    expect(initial.addScan).not.toHaveBeenCalled();
  });

  test('phone-joined mengirim potret bersesi; ledakan perubahan digabung dan yang terakhir terbaru', async () => {
    const initial = options();
    const { server, rerender, result } = await mount(initial);
    expect(server.stream().url).toContain(
      'computerId=fake-computer-1&name=PC-FAKE&epoch=fake-epoch-1',
    );
    expect(server.of('snapshot')).toHaveLength(0);
    server.stream().send('phone-joined', { sameAccount: true });
    await waitFor(() => expect(server.of('snapshot')).toHaveLength(1));
    expect(server.of('snapshot')[0]).toMatchObject({ snapshot: { session: 'fake-session-1' } });
    expect(result.current.connected).toBe(true);
    for (let n = 1; n <= 8; n++) {
      rerender({
        ...initial,
        snapshot: { ...initial.snapshot, rows: Array.from({ length: n }, (_, i) => row(i + 1)) },
      });
    }
    await waitFor(() => expect(server.of('snapshot')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(server.of('snapshot')).toHaveLength(2);
    expect(
      (server.of('snapshot')[1] as { snapshot: { rows: unknown[] } }).snapshot.rows,
    ).toHaveLength(8);
    server.stream().send('phone-left');
    await waitFor(() => expect(result.current.connected).toBe(false));
  });

  test('publish: 429 diulang dengan keadaan terbaru; 404 dan 422 tidak diulang', async () => {
    const initial = options();
    const { server, rerender } = await mount(initial);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 1_500));
    server.failures.snapshot = [429, 404, 422];
    server.stream().send('phone-joined', { sameAccount: true });
    await waitFor(() => expect(server.of('snapshot')).toHaveLength(1));
    rerender({ ...initial, snapshot: { ...initial.snapshot, rows: [row(1)] } });
    await waitFor(() => expect(server.of('snapshot')).toHaveLength(2), { timeout: 3_000 });
    expect(server.of('snapshot')[1]).toMatchObject({ snapshot: { rows: [{ id: 1 }] } });
    await wait();
    expect(server.of('snapshot')).toHaveLength(2);
    rerender(initial);
    await waitFor(() => expect(server.of('snapshot')).toHaveLength(3));
    await wait();
    expect(server.of('snapshot')).toHaveLength(3);
  }, 10_000);

  test('id ganda (selagi berjalan, sesudah selesai, sesudah Putuskan) hanya menambah sekali', async () => {
    let finish!: (value: 'added') => void;
    const addScan = vi.fn(() => new Promise<'added'>((resolve) => (finish = resolve)));
    const remove = vi.fn(async () => {});
    const { server, result } = await mount(options({ addScan, remove }));
    server.stream().send('command', add);
    server.stream().send('command', add);
    await waitFor(() => expect(addScan).toHaveBeenCalledTimes(1));
    act(() => finish('added'));
    await waitFor(() => expect(server.of('replies')).toHaveLength(2));
    server
      .stream()
      .send('command', { id: 'c2', type: 'remove', session: 'fake-session-1', rowId: 1 });
    await waitFor(() => expect(remove).toHaveBeenCalledWith(1));

    await act(() => result.current.disconnect());
    await waitFor(() => expect(server.streams).toHaveLength(2));
    expect(server.streams[0]?.aborted).toBe(true);
    expect(server.stream().url).toContain('epoch=fake-epoch-2');
    server.stream().send('command', add);
    await waitFor(() => expect(server.of('replies')).toHaveLength(4));
    expect(addScan).toHaveBeenCalledTimes(1);
    expect(server.of('replies').at(-1)).toMatchObject({ commandId: 'c1', result: 'ok' });
  });

  test('sesi lama = stale, baris tertahan = stale, format Merk lain = stale, perintah rusak diabaikan', async () => {
    const update = vi.fn(async () => {
      throw new Error('tertahan');
    });
    const onFormat = vi.fn();
    const onCamera = vi.fn();
    const { server, result } = await mount(options({ update, onFormat, onCamera }));
    const send = (data: unknown) => server.stream().send('command', data);
    const edit = { type: 'update', rowId: 1, username: 'op', password: SECRET };
    send({ ...edit, id: 'a', session: 'sesi-lama' });
    send({ ...edit, id: 'b', session: 'fake-session-1' });
    send({
      id: 'c',
      type: 'format',
      brandId: 'lain',
      username: 'admin',
      password: '{pw}',
      charset: 'upper',
    });
    send({
      id: 'd',
      type: 'format',
      brandId: 'b1',
      username: 'admin',
      password: 'tetap',
      charset: 'upper',
    });
    send({ id: 'e', type: 'camera', open: true });
    send({ id: 'f', type: 'inject' });
    await waitFor(() => expect(server.of('replies')).toHaveLength(5));
    expect(server.of('replies').map((reply) => reply.result)).toEqual([
      'stale',
      'stale',
      'stale',
      'invalid',
      'ok',
    ]);
    expect(update).toHaveBeenCalledTimes(1);
    expect(onFormat).not.toHaveBeenCalled();
    expect(onCamera).toHaveBeenCalledWith(true);
    expect(result.current.reading).toBe(true);
  });

  test('sandi tidak masuk storage atau konsol; enabled=false menutup aliran', async () => {
    const spies = (['log', 'warn', 'error', 'info'] as const).map((name) =>
      vi.spyOn(console, name),
    );
    const initial = options();
    const { server, rerender } = await mount(initial);
    server.stream().send('phone-joined', { sameAccount: false });
    server.stream().send('command', { ...add, id: 's1' });
    await waitFor(() => expect(server.of('replies')).toHaveLength(1));
    const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    expect(stored).not.toContain(SECRET);
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    rerender({ ...initial, enabled: false });
    await waitFor(() => expect(server.stream().aborted).toBe(true));
    for (const spy of spies) spy.mockRestore();
  });

  test('ketikan manual tidak menambah ulang pasangan yang ada atau pernah ditolak', async () => {
    const bridge = createFakeBridge();
    const entry = { id: 1, username: 'op', source: 'ocr-phone' as const };
    bridge.setCredentialEntries([
      { ...entry, password: 'ditolak', state: 'rejected' },
      { ...entry, id: 2, password: 'menunggu', state: 'waiting' },
      { ...entry, id: 3, password: 'benar', original: 'salah', state: 'success' },
      // Alternatif huruf mirip yang sudah ditolak sementara barisnya masih berjalan.
      { ...entry, id: 4, password: 'A0B', rejected: ['AOB'], state: 'waiting' },
      // Password utama sudah ditolak, alternatifnya belum habis.
      { ...entry, id: 5, password: 'C0D', rejected: ['C0D'], state: 'waiting' },
      // Sama dengan alternatif ditolak milik baris 4, tetapi sudah menjadi baris sendiri (diketik di komputer).
      { ...entry, id: 6, password: 'E0F', rejected: ['EOF'], state: 'waiting' },
      { ...entry, id: 7, password: 'EOF', state: 'waiting' },
    ]);
    const initial = options({ bridge });
    const { server } = await mount(initial);
    for (const password of ['ditolak', 'menunggu', 'salah', 'AOB', 'C0D', 'EOF']) {
      server.stream().send('command', { ...add, id: `i4-${password}`, password, manual: true });
    }
    await waitFor(() => expect(server.of('replies')).toHaveLength(6));
    expect(server.of('replies').map((reply) => reply.result)).toEqual([
      'already-rejected',
      'exists',
      'already-rejected',
      'already-rejected',
      'already-rejected',
      'exists',
    ]);
    expect(initial.add).not.toHaveBeenCalled();
  });

  test('perintah yang sudah diproses tetap diingat sesudah halaman ditinggalkan', async () => {
    const initial = options();
    const { server, unmount } = await mount(initial);
    server.stream().send('command', { ...add, id: 'r1' });
    await waitFor(() => expect(server.of('replies')).toHaveLength(1));
    unmount();
    const again = renderHook(() => useOcrLink(initial));
    await waitFor(() => expect(again.result.current.ready).toBe(true));
    server.stream().send('command', { ...add, id: 'r1' });
    await waitFor(() => expect(server.of('replies')).toHaveLength(2));
    expect(initial.addScan).toHaveBeenCalledTimes(1);
  });

  test('potret yang menggantung dibatalkan dan tidak menahan potret berikutnya', async () => {
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal);
    const initial = options();
    const { server } = await mount(initial);
    server.failures.snapshot = [0];
    server.stream().send('phone-joined', { sameAccount: true });
    await waitFor(() => expect(server.of('snapshot')).toHaveLength(1));
    act(() => timeout.abort());
    await waitFor(() => expect(server.of('snapshot')).toHaveLength(2), { timeout: 3_000 });
    spy.mockRestore();
  });
});
