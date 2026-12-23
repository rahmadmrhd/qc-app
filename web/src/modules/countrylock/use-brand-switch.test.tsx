import type { RotationStatus } from '@countrylock/bridge-contract';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createFakeBridge } from './fake-bridge';
import type { ProfileChoice } from './lib/bundle-profile';
import { useBrandSwitch } from './use-brand-switch';
import { useRouterRotation } from './use-router-rotation';

const UBNT: ProfileChoice = {
  brandId: 'u',
  driver: 'ubiquiti',
  name: 'Ubiquiti',
  bridge: 'UBNTSingle',
};
const MIKROTIK: ProfileChoice = {
  brandId: 'm',
  driver: 'mikrotik',
  name: 'Mikrotik',
  bridge: 'BridgeMikrotik',
};

function rotation(patch: Partial<RotationStatus> = {}): RotationStatus {
  return { activePort: null, switching: false, drift: 'diverged', journal: null, ...patch };
}
const ACTIVE = rotation({ activePort: 'ether3', drift: 'none' });

function setup(
  options: {
    from?: RotationStatus | null;
    to?: RotationStatus | null;
    result?: Awaited<ReturnType<ReturnType<typeof createFakeBridge>['routerRotation']['moveTo']>>;
    choices?: ProfileChoice[];
  } = {},
) {
  const { from = ACTIVE, to = rotation(), choices = [UBNT, MIKROTIK] } = options;
  const moveTo = vi.fn(async () => options.result ?? { ok: true as const, active: 'ether3' });
  const bridge = createFakeBridge({
    routerRotation: { status: async (id) => (id === 'u' ? from : to), moveTo },
  });
  const select = vi.fn();
  function Harness() {
    const routerRotation = useRouterRotation(bridge, 'u');
    const brandSwitch = useBrandSwitch({
      bridge,
      rotation: routerRotation,
      brandId: 'u',
      choices,
      disabled: false,
      select,
    });
    return (
      <>
        <button type="button" onClick={() => void brandSwitch.request('m')}>
          Ganti
        </button>
        {brandSwitch.dialog}
      </>
    );
  }
  render(<Harness />);
  return { moveTo, select };
}

const request = () => userEvent.click(screen.getByRole('button', { name: 'Ganti' }));

afterEach(() => vi.restoreAllMocks());

describe('useBrandSwitch', () => {
  test('beda bridge dengan port aktif: konfirmasi dulu, lalu pindah dan ganti Merk', async () => {
    const t = setup();
    await request();
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('ether3');
    expect(dialog).toHaveTextContent('UBNTSingle');
    expect(dialog).toHaveTextContent('BridgeMikrotik');
    expect(t.moveTo).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Pindahkan dan ganti Merk' }));
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    expect(t.moveTo).toHaveBeenCalledWith('u', 'm', 'ether3');
  });

  test('Batal: router dan Merk tidak berubah', async () => {
    const t = setup();
    await request();
    await userEvent.click(await screen.findByRole('button', { name: 'Batal' }));
    expect(t.moveTo).not.toHaveBeenCalled();
    expect(t.select).not.toHaveBeenCalled();
  });

  test.each(['busy', 'unreachable', 'verify-failed'] as const)(
    'pindah gagal (%s): Merk tetap dan alasannya tampil',
    async (outcome) => {
      const error = vi.spyOn(toast, 'error');
      const t = setup({ result: { ok: false, outcome } });
      await request();
      await userEvent.click(
        await screen.findByRole('button', { name: 'Pindahkan dan ganti Merk' }),
      );
      await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      expect(t.select).not.toHaveBeenCalled();
    },
  );

  test('bridge Merk baru sudah punya port: langsung ganti tanpa menulis ke router', async () => {
    const info = vi.spyOn(toast, 'info');
    const t = setup({ to: rotation({ activePort: 'ether2', drift: 'none' }) });
    await request();
    await waitFor(() => expect(t.select).toHaveBeenCalledWith('m'));
    expect(info.mock.calls[0]?.[0]).toContain('ether2');
    expect(t.moveTo).not.toHaveBeenCalled();
  });

  test('tak ada port di bridge lama, atau bridge sama: langsung ganti', async () => {
    const empty = setup({ from: rotation() });
    await request();
    await waitFor(() => expect(empty.select).toHaveBeenCalledWith('m'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('bridge sama: langsung ganti tanpa bertanya', async () => {
    const same = setup({ choices: [UBNT, { ...MIKROTIK, bridge: 'UBNTSingle' }] });
    await request();
    await waitFor(() => expect(same.select).toHaveBeenCalledWith('m'));
    expect(same.moveTo).not.toHaveBeenCalled();
  });

  test('lebih dari satu port di bridge lama: diminta memilih Interface dulu', async () => {
    const error = vi.spyOn(toast, 'error');
    const t = setup({ from: rotation({ activePort: 'ether3', drift: 'half' }) });
    await request();
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(error.mock.calls[0]?.[0]).toContain('Interface');
    expect(t.select).not.toHaveBeenCalled();
  });

  test('router tak terbaca: Merk tetap, tidak menebak', async () => {
    const error = vi.spyOn(toast, 'error');
    const t = setup({ to: rotation({ drift: 'none' }) });
    await request();
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(t.select).not.toHaveBeenCalled();
    act(() => undefined);
  });
});
