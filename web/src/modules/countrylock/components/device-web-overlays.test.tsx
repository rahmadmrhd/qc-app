// Lapisan nyata (Radix Dialog, AlertDialog, DropdownMenu, daftar LinkField, sidebar overlay) menyembunyikan penampil
// dan melepasnya lagi; tooltip tidak. Komponen sungguhan, bukan simpul sintetis (halaman memakai yang sama).
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LinkField } from '@/components/link-field';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sidebar, SidebarProvider } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { createFakeBridge, type FakeBridge } from '../fake-bridge';
import { useDeviceWeb } from '../use-device-web';
import { useViewerFold } from '../use-viewer-fold';
import { DeviceWebPanel } from './device-web-panel';

let spy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  document.documentElement.style.setProperty('--headroom-offset', '56px');
  spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return {
      x: 100,
      y: 200,
      top: 200,
      left: 100,
      right: 0,
      bottom: 0,
      width: 800,
      height: 500,
      toJSON() {},
    };
  });
});

afterEach(() => {
  spy.mockRestore();
  window.innerWidth = 1024;
  document.documentElement.style.removeProperty('--headroom-offset');
});

function Stage({ bridge, children }: { bridge: FakeBridge; children?: React.ReactNode }) {
  const device = useDeviceWeb(bridge);
  const fold = useViewerFold();
  return (
    <>
      <DeviceWebPanel device={device} fold={fold} blocked={false} />
      {children}
    </>
  );
}

const visibleFlag = (bridge: FakeBridge) =>
  bridge.deviceWebCalls.filter((c) => c.name === 'setVisible').at(-1)?.visible;

async function mountShown(children?: React.ReactNode) {
  const bridge = createFakeBridge();
  const view = render(<Stage bridge={bridge}>{children}</Stage>);
  await act(async () => {
    bridge.emitDeviceWeb({ state: 'loaded', host: '192.168.88.5' });
  });
  await waitFor(() => expect(visibleFlag(bridge)).toBe(true));
  return { bridge, ...view };
}

describe('lapisan nyata menyembunyikan penampil', () => {
  test('Radix Dialog: hilang saat terbuka, kembali saat ditutup', async () => {
    const { bridge } = await mountShown(
      <Dialog>
        <DialogTrigger>buka dialog</DialogTrigger>
        <DialogContent>
          <DialogTitle>Judul</DialogTitle>
          <DialogDescription>Isi</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'buka dialog' }));
    await waitFor(() => expect(visibleFlag(bridge)).toBe(false));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(visibleFlag(bridge)).toBe(true));
  });

  test('Radix AlertDialog: hilang saat terbuka, kembali saat dibatalkan', async () => {
    const { bridge } = await mountShown(
      <AlertDialog>
        <AlertDialogTrigger>buka konfirmasi</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Yakin?</AlertDialogTitle>
          <AlertDialogDescription>Isi</AlertDialogDescription>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <AlertDialogAction>Lanjut</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'buka konfirmasi' }));
    await waitFor(() => expect(visibleFlag(bridge)).toBe(false));
    await userEvent.click(await screen.findByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(visibleFlag(bridge)).toBe(true));
  });

  test('DropdownMenu: hilang saat menu terbuka, kembali saat ditutup', async () => {
    const { bridge } = await mountShown(
      <DropdownMenu>
        <DropdownMenuTrigger>pemicu menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Butir</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'pemicu menu' }));
    await screen.findByRole('menu');
    await waitFor(() => expect(visibleFlag(bridge)).toBe(false));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(visibleFlag(bridge)).toBe(true));
  });

  test('daftar LinkField (listbox): hilang saat terbuka, kembali setelah memilih', async () => {
    const { bridge } = await mountShown(
      <LinkField
        id="uji-link"
        label="Merk"
        value={null}
        options={[
          { id: 'a', label: 'Alfa' },
          { id: 'b', label: 'Beta' },
        ]}
        onChange={() => undefined}
        localFilter
      />,
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Merk' }));
    await screen.findByRole('listbox');
    await waitFor(() => expect(visibleFlag(bridge)).toBe(false));
    await userEvent.click(await screen.findByRole('option', { name: 'Alfa' }));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await waitFor(() => expect(visibleFlag(bridge)).toBe(true));
  });

  test('sidebar overlay (768-959 px): hilang saat terbuka, kembali saat ditutup; tersemat (>= 960) tidak', async () => {
    // 950 px: di rentang overlay (768-959) dan cukup lebar untuk badan penampil di mock.
    window.innerWidth = 950;
    function Host() {
      return (
        <SidebarProvider open>
          <Sidebar collapsible="icon">isi sidebar</Sidebar>
        </SidebarProvider>
      );
    }
    const bridge = createFakeBridge();
    const view = render(
      <Stage bridge={bridge}>
        <Host />
      </Stage>,
    );
    await act(async () => {
      bridge.emitDeviceWeb({ state: 'loaded', host: '192.168.88.5' });
    });
    await waitFor(() => expect(visibleFlag(bridge)).toBe(false));
    view.rerender(
      <Stage bridge={bridge}>
        <SidebarProvider open={false}>
          <Sidebar collapsible="icon">isi sidebar</Sidebar>
        </SidebarProvider>
      </Stage>,
    );
    await waitFor(() => expect(visibleFlag(bridge)).toBe(true));
    // Rentang lebar: sidebar tersemat, bukan lapisan.
    window.innerWidth = 1200;
    view.rerender(
      <Stage bridge={bridge}>
        <SidebarProvider open>
          <Sidebar collapsible="icon">isi sidebar</Sidebar>
        </SidebarProvider>
      </Stage>,
    );
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(visibleFlag(bridge)).toBe(true);
  });

  test('tooltip tidak menyembunyikan penampil dan tidak merebut fokus', async () => {
    const focusBefore = document.activeElement;
    const { bridge } = await mountShown(
      <Tooltip defaultOpen>
        <TooltipTrigger>pemicu tooltip</TooltipTrigger>
        <TooltipContent>Petunjuk</TooltipContent>
      </Tooltip>,
    );
    await screen.findAllByText('Petunjuk');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    expect(visibleFlag(bridge)).toBe(true);
    // Tidak pernah disembunyikan sejak ditampilkan.
    const calls = bridge.deviceWebCalls.filter((c) => c.name === 'setVisible');
    const firstTrue = calls.findIndex((c) => c.visible === true);
    expect(calls.slice(firstTrue).every((c) => c.visible === true)).toBe(true);
    expect(document.activeElement).toBe(focusBefore);
  });
});
