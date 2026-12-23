import type { RotationResult, RotationStatus } from '@countrylock/bridge-contract';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { toast } from 'sonner';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createFakeBridge } from './fake-bridge';
import type { ProfileChoice } from './lib/bundle-profile';
import { followHeld, useBrandSwitch } from './use-brand-switch';
import { useRouterRotation } from './use-router-rotation';

const choice = (brandId: string, name: string, bridge: string): ProfileChoice => ({
  brandId,
  driver: 'mikrotik',
  name,
  bridge,
});
const UBNT = choice('u', 'Ubiquiti', 'UBNTSingle');
const MIKROTIK = choice('m', 'Mikrotik', 'BridgeMikrotik');
const LAIN = choice('x', 'Lain', 'BridgeLain');

const status = (patch: Partial<RotationStatus>): RotationStatus => ({
  activePort: null,
  switching: false,
  drift: 'none',
  journal: null,
  routerKey: 'sn:A',
  ...patch,
});
const EMPTY = status({ drift: 'diverged' });
const UNREADABLE = status({ routerKey: undefined });
const at = (activePort: string) => status({ activePort });

interface HarnessProps {
  disabled?: boolean;
  held?: boolean;
  choices?: ProfileChoice[];
}

function setup(
  options: {
    ports?: Record<string, RotationStatus | null>;
    results?: RotationResult[];
    brandId?: string | null;
    choices?: ProfileChoice[];
    gate?: Promise<void>;
  } = {},
) {
  const { choices = [UBNT, MIKROTIK], brandId: initial = 'u' } = options;
  const ports = options.ports ?? { u: at('ether3'), m: EMPTY };
  const results = [...(options.results ?? [])];
  const moveTo = vi.fn(
    async (_from: string, _to: string, port: string): Promise<RotationResult> =>
      results.shift() ?? { ok: true, active: port },
  );
  let gate = options.gate;
  const reads: string[] = [];
  const bridge = createFakeBridge({
    routerRotation: {
      status: async (id) => {
        reads.push(id);
        await gate;
        return ports[id] ?? null;
      },
      moveTo,
    },
  });
  const select = vi.fn();
  function Harness({ disabled = false, held = false, choices: current = choices }: HarnessProps) {
    const [brandId, setBrandId] = useState(initial);
    const routerRotation = useRouterRotation(bridge, brandId);
    const brandSwitch = useBrandSwitch({
      bridge,
      rotation: routerRotation,
      brandId,
      choices: current,
      disabled,
      held,
      select: (id) => {
        select(id);
        setBrandId(id);
      },
    });
    return (
      <>
        {current.map((c) => (
          <button key={c.brandId} type="button" onClick={() => void brandSwitch.request(c.brandId)}>
            {`Pilih ${c.name}`}
          </button>
        ))}
        <output>{brandSwitch.checking ? 'memeriksa' : 'siap'}</output>
        {brandSwitch.dialog}
      </>
    );
  }
  const view = render(<Harness />);
  const gateNext = (next: Promise<void>) => {
    gate = next;
  };
  const update = (props: HarnessProps) => view.rerender(<Harness {...props} />);
  return { moveTo, select, update, ports, reads, unmount: view.unmount, gateNext };
}

const pick = (name = 'Mikrotik') =>
  userEvent.click(screen.getByRole('button', { name: `Pilih ${name}` }));
const confirm = async () =>
  userEvent.click(await screen.findByRole('button', { name: 'Pindahkan dan ganti Merk' }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useBrandSwitch: router terbaca', () => {
  test('beda bridge dengan port aktif: konfirmasi dulu, lalu pindah dan ganti Merk', async () => {
    const t = setup();
    await pick();
    const dialog = await screen.findByRole('alertdialog');
    for (const text of ['ether3', 'UBNTSingle', 'BridgeMikrotik'])
      expect(dialog).toHaveTextContent(text);
    expect(t.moveTo).not.toHaveBeenCalled();
    await confirm();
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    expect(t.moveTo).toHaveBeenCalledWith('u', 'm', 'ether3', 'sn:A');
  });

  test('Merk pertama sesudah aplikasi dibuka: port dicari di bridge Merk lain', async () => {
    const t = setup({
      brandId: null,
      choices: [LAIN, UBNT, MIKROTIK],
      ports: { x: EMPTY, u: at('ether3'), m: EMPTY },
    });
    await pick();
    await confirm();
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    expect(t.moveTo).toHaveBeenCalledWith('u', 'm', 'ether3', 'sn:A');
  });

  test('Batal: router dan Merk tidak berubah', async () => {
    const t = setup();
    await pick();
    await userEvent.click(await screen.findByRole('button', { name: 'Batal' }));
    expect(t.moveTo).not.toHaveBeenCalled();
    expect(t.select).not.toHaveBeenCalled();
  });

  test.each(['busy', 'verify-failed'] as const)(
    'pindah gagal (%s): Merk tetap dan alasannya tampil',
    async (outcome) => {
      const error = vi.spyOn(toast, 'error');
      const t = setup({ results: [{ ok: false, outcome }] });
      await pick();
      await confirm();
      await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      expect(t.select).not.toHaveBeenCalled();
    },
  );

  test('bridge Merk baru sudah punya port: langsung ganti tanpa menulis ke router', async () => {
    const info = vi.spyOn(toast, 'info');
    const t = setup({ ports: { u: at('ether3'), m: at('ether2') } });
    await pick();
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    expect(info.mock.calls[0]?.[0]).toContain('ether2');
    expect(t.moveTo).not.toHaveBeenCalled();
  });

  test.each([
    ['tak ada port di bridge mana pun', { ports: { u: EMPTY, m: EMPTY } }],
    ['bridge sama', { choices: [UBNT, { ...MIKROTIK, bridge: 'UBNTSingle' }] }],
  ])('%s: langsung ganti tanpa bertanya', async (_name, options) => {
    const t = setup(options);
    await pick();
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(t.moveTo).not.toHaveBeenCalled();
  });

  test('lebih dari satu port di bridge lama: diminta memilih Interface dulu', async () => {
    const error = vi.spyOn(toast, 'error');
    const t = setup({ ports: { u: status({ activePort: 'ether3', drift: 'half' }), m: EMPTY } });
    await pick();
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(error.mock.calls[0]?.[0]).toContain('Interface');
    expect(t.select).not.toHaveBeenCalled();
  });

  test('inject mulai selagi router dibaca: permintaan gugur', async () => {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const t = setup({ gate });
    await pick();
    expect(screen.getByText('memeriksa')).toBeInTheDocument();
    t.update({ disabled: true });
    await act(async () => open());
    expect(await screen.findByText('siap')).toBeInTheDocument();
    expect(t.select).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('inject mulai atau bridge berubah selagi dialog terbuka: dialog tertutup dan tidak muncul lagi', async () => {
    const t = setup();
    await pick();
    await screen.findByRole('alertdialog');
    t.update({ disabled: true });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    t.update({});
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await pick();
    await screen.findByRole('alertdialog');
    t.update({ choices: [UBNT, { ...MIKROTIK, bridge: 'BridgeLain' }] });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(t.moveTo).not.toHaveBeenCalled();
  });
});

describe('useBrandSwitch: router terputus saat Merk diganti', () => {
  const tick = () => act(() => vi.advanceTimersByTimeAsync(5_000));

  /** Ganti ke Mikrotik selagi router tak terbaca; Merk berganti dan pemindahan menunggu. */
  async function offline(options: Parameters<typeof setup>[0] = {}, seen: string | null = 'sn:A') {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = setup({
      ports: { u: seen ? status({ activePort: 'ether3', routerKey: seen }) : UNREADABLE, m: EMPTY },
      ...options,
    });
    // Router sempat terbaca di Merk lama (SN-nya dikenal), lalu terputus.
    await act(() => vi.advanceTimersByTimeAsync(50));
    Object.assign(t.ports, { u: UNREADABLE, m: UNREADABLE });
    act(() => screen.getByRole('button', { name: 'Pilih Mikrotik' }).click());
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    await tick();
    expect(t.moveTo).not.toHaveBeenCalled();
    return t;
  }

  test('terhubung lagi: port dipindahkan otomatis ke bridge Merk di panel, sekali saja', async () => {
    const t = await offline();
    Object.assign(t.ports, { u: at('ether3'), m: EMPTY });
    await tick();
    expect(t.moveTo).toHaveBeenCalledWith('u', 'm', 'ether3', 'sn:A');
    await tick();
    expect(t.moveTo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('terputus sesudah operator setuju: Merk tetap berganti dan port menyusul', async () => {
    const info = vi.spyOn(toast, 'info');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = setup({ results: [{ ok: false, outcome: 'unreachable' }] });
    act(() => screen.getByRole('button', { name: 'Pilih Mikrotik' }).click());
    const button = await screen.findByRole('button', { name: 'Pindahkan dan ganti Merk' });
    act(() => button.click());
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    expect(info).toHaveBeenCalledTimes(1);
    await tick();
    expect(t.moveTo).toHaveBeenCalledTimes(2);
  });

  test('port ternyata di bridge Merk lain: tidak dipindah otomatis, operator ditanya', async () => {
    const t = await offline({ choices: [LAIN, UBNT, MIKROTIK] });
    Object.assign(t.ports, { u: EMPTY, m: EMPTY, x: at('ether4') });
    await tick();
    expect(t.moveTo).not.toHaveBeenCalled();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('BridgeLain');
    act(() => screen.getByRole('button', { name: 'Pindahkan port' }).click());
    t.reads.length = 0;
    await waitFor(() => expect(t.moveTo).toHaveBeenCalledWith('x', 'm', 'ether4', 'sn:A'));
    // Status Merk di panel dibaca ulang (tanpa itu inject tertahan), dan pilihan panel tidak direset.
    await waitFor(() => expect(t.reads).toContain('m'));
    expect(t.select).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['router lain (SN berbeda)', 'sn:LAMA', 'sn:A', true],
    ['SN belum pernah terbaca', null, 'sn:A', false],
    // Kunci cadangan (nama + model) bisa sama di dua router, jadi tidak membuktikan router yang sama atau berbeda.
    ['kunci tanpa SN yang sama', 'ib:MikroTik::RB750', 'ib:MikroTik::RB750', false],
    ['SN gagal terbaca saat kembali', 'sn:A', 'ib:MikroTik::RB750', false],
  ])('%s: tidak dipindah otomatis, operator ditanya', async (_name, seen, now, mentions) => {
    const t = await offline({}, seen);
    Object.assign(t.ports, {
      u: status({ activePort: 'ether3', routerKey: now }),
      m: { ...EMPTY, routerKey: now },
    });
    await tick();
    expect(t.moveTo).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    expect((dialog.textContent ?? '').includes('nomor serinya berbeda')).toBe(mentions);
    act(() => screen.getByRole('button', { name: 'Pindahkan port' }).click());
    await waitFor(() => expect(t.moveTo).toHaveBeenCalledWith('u', 'm', 'ether3', now));
  });

  test('Merk diganti dua kali selagi terputus: port dari Merk paling awal yang menyusul', async () => {
    const t = await offline({ choices: [LAIN, UBNT, MIKROTIK] });
    act(() => screen.getByRole('button', { name: 'Pilih Lain' }).click());
    await waitFor(() => expect(t.select).toHaveBeenLastCalledWith('x'));
    Object.assign(t.ports, { u: at('ether3'), m: EMPTY, x: EMPTY });
    await tick();
    expect(t.moveTo).toHaveBeenCalledWith('u', 'x', 'ether3', 'sn:A');
  });

  test('halaman ditutup selagi router dibaca: tidak menulis', async () => {
    let open: () => void = () => undefined;
    const t = await offline();
    t.gateNext(
      new Promise<void>((resolve) => {
        open = resolve;
      }),
    );
    Object.assign(t.ports, { u: at('ether3'), m: EMPTY });
    await tick();
    t.unmount();
    await act(async () => open());
    expect(t.moveTo).not.toHaveBeenCalled();
  });

  test('router tak terbaca: hanya satu bridge yang dibaca tiap percobaan', async () => {
    const t = await offline({ choices: [LAIN, UBNT, MIKROTIK] });
    t.reads.length = 0;
    await tick();
    expect(t.reads).toEqual(['m']);
  });

  test('operator kembali ke Merk lama sebelum terhubung: tidak ada yang dipindah', async () => {
    const t = await offline();
    act(() => screen.getByRole('button', { name: 'Pilih Ubiquiti' }).click());
    await waitFor(() => expect(t.select).toHaveBeenLastCalledWith('u'));
    Object.assign(t.ports, { u: at('ether3'), m: EMPTY });
    await tick();
    await tick();
    expect(t.moveTo).not.toHaveBeenCalled();
  });

  test.each([{ disabled: true }, { held: true }])('%o: menunggu dulu', async (props) => {
    const t = await offline();
    t.update(props);
    Object.assign(t.ports, { u: at('ether3'), m: EMPTY });
    await tick();
    expect(t.moveTo).not.toHaveBeenCalled();
    t.update({});
    await tick();
    expect(t.moveTo).toHaveBeenCalledTimes(1);
  });

  test('router sibuk: dicoba lagi; ditolak router: berhenti dan alasannya tampil', async () => {
    const error = vi.spyOn(toast, 'error');
    const t = await offline({
      results: [
        { ok: false, outcome: 'busy' },
        { ok: false, outcome: 'verify-failed' },
      ],
    });
    Object.assign(t.ports, { u: at('ether3'), m: EMPTY });
    await tick();
    expect(error).not.toHaveBeenCalled();
    await tick();
    expect(error).toHaveBeenCalledTimes(1);
    await tick();
    expect(t.moveTo).toHaveBeenCalledTimes(2);
  });

  test('bridge Merk di panel ternyata sudah punya port: selesai tanpa menulis', async () => {
    const t = await offline();
    Object.assign(t.ports, { u: at('ether3'), m: at('ether2') });
    await tick();
    Object.assign(t.ports, { m: EMPTY });
    await tick();
    expect(t.moveTo).not.toHaveBeenCalled();
  });

  test('port terlepas dari semua bridge: operator diberi tahu port mana', async () => {
    const error = vi.spyOn(toast, 'error');
    const t = await offline();
    const journal = { from: 'ether3', to: 'ether3', bridge: 'UBNTSingle', startedAt: '' };
    Object.assign(t.ports, { u: { ...EMPTY, journal }, m: EMPTY });
    await tick();
    expect(error.mock.calls[0]?.[0]).toContain('ether3');
  });
});

test.each([
  [{ held: 'Jaringan komputer belum sesuai' }, 'waiting-network', true],
  [{ held: null }, 'auth-failed', true],
  [{ held: null }, 'searching', false],
  [null, null, false],
] as const)(
  'followHeld(%o, %s) = %s: sandi router tidak dikirim di jaringan lain',
  (network, router, expected) => {
    expect(followHeld(network, router)).toBe(expected);
  },
);
