import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_LAYOUT, type LayoutPrefs } from '../../lib/layout-prefs';
import type { WorkbenchLayout } from '../../use-workbench-layout';
import { WorkbenchFrame, type WorkbenchFrameProps } from './workbench-frame';

beforeEach(() => localStorage.clear());

function layoutOf(patch: Partial<LayoutPrefs> = {}): WorkbenchLayout {
  return {
    prefs: { ...DEFAULT_LAYOUT, sizes: { ...DEFAULT_LAYOUT.sizes }, ...patch },
    applyPreset: vi.fn(),
    setFlag: vi.fn(),
    setSizes: vi.fn(),
    setBottomTab: vi.fn(),
    reset: vi.fn(),
  };
}

function frame(patch: Partial<WorkbenchFrameProps> = {}) {
  const props: WorkbenchFrameProps = {
    layout: layoutOf(),
    panelOpenMobile: false,
    onPanelOpenMobileChange: vi.fn(),
    controls: <div>isi kontrol</div>,
    editor: <div>isi editor</div>,
    bottom: <div>isi bawah</div>,
    status: <div>isi status</div>,
    multi: false,
    showWeb: true,
    onDraggingChange: vi.fn(),
    range: 'wide',
    // Fix item 5 (putaran perbaikan review): toolbar permanen kini milik `WorkbenchFrame` sendiri, bukan lagi
    // `EditorArea` (lihat `editor-area.tsx`).
    showPanelButton: false,
    onShowPanel: vi.fn(),
    onToggleWeb: vi.fn(),
    ...patch,
  };
  return { props, ...render(<WorkbenchFrame {...props} />) };
}

const slot = (name: string) => document.querySelector(`[data-slot="${name}"]`);

test('rentang wide: panel kontrol, editor, panel bawah, dan status semuanya dirender', () => {
  frame();
  expect(slot('workbench')).toHaveAttribute('data-range', 'wide');
  expect(within(slot('workbench-panel') as HTMLElement).getByText('isi kontrol')).toBeVisible();
  expect(within(slot('workbench-editor') as HTMLElement).getByText('isi editor')).toBeVisible();
  expect(within(slot('workbench-bottom') as HTMLElement).getByText('isi bawah')).toBeVisible();
  expect(within(slot('workbench-status') as HTMLElement).getByText('isi status')).toBeVisible();
});

test('showPanel=false tidak merender panel kontrol', () => {
  frame({ layout: layoutOf({ showPanel: false }) });
  expect(slot('workbench-panel')).toBeNull();
  expect(screen.queryByText('isi kontrol')).not.toBeInTheDocument();
  expect(screen.getByText('isi editor')).toBeInTheDocument();
});

test('showBottom=false tanpa panel bawah dan tanpa pembatas horizontal', () => {
  frame({ layout: layoutOf({ showBottom: false }) });
  expect(slot('workbench-bottom')).toBeNull();
  expect(screen.queryByText('isi bawah')).not.toBeInTheDocument();
  const sashes = [...document.querySelectorAll('[data-slot="workbench-sash"]')];
  expect(sashes.some((s) => s.getAttribute('aria-orientation') === 'horizontal')).toBe(false);
});

test('showStatus=false tanpa bilah status', () => {
  frame({ layout: layoutOf({ showStatus: false }) });
  expect(slot('workbench-status')).toBeNull();
});

test('pembatas punya role separator dan dapat difokus', () => {
  frame();
  const sashes = [...document.querySelectorAll<HTMLElement>('[data-slot="workbench-sash"]')];
  expect(sashes).toHaveLength(2);
  for (const sash of sashes) {
    expect(sash).toHaveAttribute('role', 'separator');
    expect(sash.tabIndex).toBeGreaterThanOrEqual(0);
    expect(sash).toHaveAttribute('aria-label');
  }
  expect(screen.getByRole('separator', { name: 'Ubah lebar panel kontrol' })).toBeInTheDocument();
  expect(screen.getByRole('separator', { name: 'Ubah tinggi panel bawah' })).toBeInTheDocument();
});

test('rentang mid: panel kontrol hanya melayang bila panelOpenMobile, dengan penutup latar', async () => {
  const { rerender, props } = frame({ range: 'mid' });
  expect(slot('workbench-panel')).toBeNull();
  expect(slot('workbench-scrim')).toBeNull();
  rerender(<WorkbenchFrame {...props} panelOpenMobile />);
  const panel = slot('workbench-panel') as HTMLElement;
  expect(panel).toHaveAttribute('data-floating');
  expect(within(panel).getByText('isi kontrol')).toBeInTheDocument();
  await userEvent.click(slot('workbench-scrim') as HTMLElement);
  expect(props.onPanelOpenMobileChange).toHaveBeenCalledWith(false);
});

test('panel melayang tertutup dengan Escape', async () => {
  const { props } = frame({ range: 'mid', panelOpenMobile: true });
  await userEvent.keyboard('{Escape}');
  expect(props.onPanelOpenMobileChange).toHaveBeenCalledWith(false);
});

test('rentang mid/small tidak merender panel kontrol sejajar walau showPanel menyala', () => {
  frame({ range: 'small' });
  expect(slot('workbench-panel')).toBeNull();
  expect(screen.getByText('isi editor')).toBeInTheDocument();
});

test('rentang small + multi: bar tab Perangkat | Penampil bergantian, keduanya tetap terpasang', async () => {
  frame({
    range: 'small',
    multi: true,
    editorLeft: <div>tabel perangkat</div>,
  });
  const tablist = screen.getByRole('tablist', { name: 'Isi editor' });
  const tabs = within(tablist).getAllByRole('tab');
  expect(tabs.map((tab) => tab.textContent)).toEqual(['Perangkat', 'Penampil']);
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByText('tabel perangkat')).toBeVisible();
  expect(screen.getByText('isi editor')).toBeInTheDocument();
  expect(screen.getByText('isi editor').parentElement).toHaveClass('hidden');
  await userEvent.click(tabs[1] as HTMLElement);
  expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByText('tabel perangkat').parentElement).toHaveClass('hidden');
  expect(screen.getByText('isi editor').parentElement).not.toHaveClass('hidden');
});

test('rentang lebar (wide) dengan multi tidak membuat bar tab dan mengabaikan editorLeft', () => {
  frame({ range: 'wide', multi: true, editorLeft: <div>tabel perangkat</div> });
  expect(screen.queryByRole('tablist', { name: 'Isi editor' })).not.toBeInTheDocument();
  expect(screen.queryByText('tabel perangkat')).not.toBeInTheDocument();
});

test('onDraggingChange(true) saat pembatas aktif diseret dan (false) saat dilepas', async () => {
  const { props } = frame();
  const sash = screen.getByRole('separator', { name: 'Ubah lebar panel kontrol' });
  act(() => sash.setAttribute('data-separator', 'active'));
  await vi.waitFor(() => expect(props.onDraggingChange).toHaveBeenCalledWith(true));
  act(() => sash.setAttribute('data-separator', 'inactive'));
  await vi.waitFor(() => expect(props.onDraggingChange).toHaveBeenLastCalledWith(false));
  expect(props.onDraggingChange).toHaveBeenCalledTimes(2);
});

test('dilepas saat seret berlangsung melaporkan selesai (penampil tak tertinggal tersembunyi)', async () => {
  const { props, unmount } = frame();
  const sash = screen.getByRole('separator', { name: 'Ubah lebar panel kontrol' });
  act(() => sash.setAttribute('data-separator', 'active'));
  await vi.waitFor(() => expect(props.onDraggingChange).toHaveBeenCalledWith(true));
  unmount();
  expect(props.onDraggingChange).toHaveBeenLastCalledWith(false);
});

test('showWeb=false pada Tunggal: region editor hilang dari DOM dan panel bawah mengisi penuh', () => {
  frame({ showWeb: false });
  expect(slot('workbench-editor')).toBeNull();
  expect(screen.queryByText('isi editor')).not.toBeInTheDocument();
  const bottom = slot('workbench-bottom') as HTMLElement;
  expect(bottom).not.toBeNull();
  expect(within(bottom).getByText('isi bawah')).toBeInTheDocument();
  // Tanpa yang lain untuk diseret: tidak ada pembatas horizontal tersisa.
  const sashes = [...document.querySelectorAll('[data-slot="workbench-sash"]')];
  expect(sashes.some((s) => s.getAttribute('aria-orientation') === 'horizontal')).toBe(false);
  // Panel bawah adalah satu-satunya region dalam grupnya (mengisi 100%, bukan sekadar disembunyikan via kelas
  // sementara ukuran sisa tetap sama seperti sebelumnya).
  const center = slot('workbench-center') as HTMLElement;
  const panelDivs = center.querySelectorAll('[data-panel]');
  expect(panelDivs).toHaveLength(1);
  expect(panelDivs[0]).toContainElement(bottom);
  expect((panelDivs[0] as HTMLElement).style.flexGrow).not.toBe('0');
});

test('showWeb=false dan showBottom=false sekaligus pada Tunggal: merender editorEmpty', () => {
  frame({
    showWeb: false,
    layout: layoutOf({ showBottom: false }),
    editorEmpty: <div>Semua panel tersembunyi</div>,
  });
  expect(slot('workbench-editor')).toBeNull();
  expect(slot('workbench-bottom')).toBeNull();
  expect(screen.queryByText('isi editor')).not.toBeInTheDocument();
  expect(screen.queryByText('isi bawah')).not.toBeInTheDocument();
  expect(screen.getByText('Semua panel tersembunyi')).toBeInTheDocument();
});

test('showWeb=false pada Multi tidak menyembunyikan region editor (dilipat di dalam editor sendiri)', () => {
  frame({ showWeb: false, multi: true });
  expect(slot('workbench-editor')).not.toBeNull();
  expect(screen.getByText('isi editor')).toBeInTheDocument();
});

test('klik dua kali pembatas mengembalikan ukuran bawaan ke layout', () => {
  const { props } = frame({ layout: layoutOf({ sizes: { panel: 420, bottom: 300, multi: 0.5 } }) });
  fireEvent.doubleClick(screen.getByRole('separator', { name: 'Ubah lebar panel kontrol' }));
  expect(props.layout.setSizes).toHaveBeenCalledWith({ panel: 300 });
  fireEvent.doubleClick(screen.getByRole('separator', { name: 'Ubah tinggi panel bawah' }));
  expect(props.layout.setSizes).toHaveBeenCalledWith({ bottom: 230 });
});

// Fix item 5 (putaran perbaikan review, butir 68): toolbar permanen kolom tengah kini milik `WorkbenchFrame`
// sendiri (bukan `EditorArea`), DI LUAR region editor yang dapat terlipat seluruhnya, sehingga tombol "Tampilkan
// panel kontrol" dan tombol mata selalu ada untuk mengembalikan panel yang terlipat.
test('toolbar permanen SELALU dirender, termasuk saat showWeb DAN showBottom sama-sama false (editorEmpty tampil)', () => {
  frame({
    showWeb: false,
    layout: layoutOf({ showBottom: false }),
    editorEmpty: <div>Semua panel tersembunyi</div>,
    showPanelButton: true,
  });
  expect(screen.getByText('Semua panel tersembunyi')).toBeInTheDocument();
  const toolbar = screen.getByRole('toolbar', { name: 'Editor' });
  expect(
    within(toolbar).getByRole('button', { name: 'Tampilkan panel kontrol' }),
  ).toBeInTheDocument();
  expect(within(toolbar).getByRole('button', { name: /panel web/i })).toBeInTheDocument();
});

test('toolbar permanen tetap ada saat showWeb=false pada Tunggal (region editor terlipat, hanya panel bawah tersisa)', () => {
  frame({ showWeb: false });
  expect(slot('workbench-editor')).toBeNull();
  expect(screen.getByRole('toolbar', { name: 'Editor' })).toBeInTheDocument();
});

test('klik tombol mata toolbar memanggil onToggleWeb', async () => {
  const { props } = frame();
  await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan panel web' }));
  expect(props.onToggleWeb).toHaveBeenCalledOnce();
});

test('showPanelButton=true merender "Tampilkan panel kontrol"; klik memanggil onShowPanel', async () => {
  const { props } = frame({ showPanelButton: true });
  const button = screen.getByRole('button', { name: 'Tampilkan panel kontrol' });
  expect(button).toBeInTheDocument();
  await userEvent.click(button);
  expect(props.onShowPanel).toHaveBeenCalledOnce();
});

test('showPanelButton=false tidak merender "Tampilkan panel kontrol"', () => {
  frame({ showPanelButton: false });
  expect(screen.queryByText('Tampilkan panel kontrol')).not.toBeInTheDocument();
});

test('showWeb=true: tombol mata aria-pressed="true" dan judul "Sembunyikan panel web"', () => {
  frame({ showWeb: true });
  const button = screen.getByRole('button', { name: 'Sembunyikan panel web' });
  expect(button).toHaveAttribute('aria-pressed', 'true');
});

test('showWeb=false: tombol mata aria-pressed="false" dan judul "Tampilkan panel web"', () => {
  frame({ showWeb: false });
  const button = screen.getByRole('button', { name: 'Tampilkan panel web' });
  expect(button).toHaveAttribute('aria-pressed', 'false');
});

// Fix item 4 (spek §5.8): rentang small + Multi + showWeb=false — tanpa tablist, tanpa tab "Penampil" sama sekali,
// `editorLeft` (tabel) mengisi sendirian.
test('rentang small + multi + showWeb=false: tanpa tablist dan tanpa tab "Penampil", editorLeft mengisi sendirian', () => {
  frame({
    range: 'small',
    multi: true,
    showWeb: false,
    editorLeft: <div>tabel perangkat</div>,
  });
  expect(screen.queryByRole('tablist', { name: 'Isi editor' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Penampil' })).not.toBeInTheDocument();
  expect(screen.getByText('tabel perangkat')).toBeInTheDocument();
  // Region editor tetap ada (Multi tidak melipat seluruhnya di WorkbenchFrame, lihat tes lain di atas).
  expect(slot('workbench-editor')).not.toBeNull();
});

test('rentang small + multi + showWeb=true (bawaan): tablist Perangkat|Penampil tetap ada seperti sebelumnya', () => {
  frame({
    range: 'small',
    multi: true,
    showWeb: true,
    editorLeft: <div>tabel perangkat</div>,
  });
  expect(screen.getByRole('tablist', { name: 'Isi editor' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Penampil' })).toBeInTheDocument();
});

test('panel ocr tampil berdampingan dengan editor saat showWeb=true, dan tetap tampil saat showWeb=false (Tunggal & Multi)', () => {
  const single = frame({ showWeb: true, ocr: <div>panel kamera ocr</div> });
  expect(screen.getByText('isi editor')).toBeInTheDocument();
  expect(screen.getByText('panel kamera ocr')).toBeInTheDocument();
  expect(slot('workbench-ocr')).not.toBeNull();
  single.unmount();

  const singleHiddenWeb = frame({
    showWeb: false,
    layout: layoutOf({ showBottom: false }),
    editorEmpty: <div>Semua panel tersembunyi</div>,
    ocr: <div>panel kamera ocr</div>,
  });
  expect(screen.queryByText('isi editor')).not.toBeInTheDocument();
  expect(screen.queryByText('Semua panel tersembunyi')).not.toBeInTheDocument();
  expect(screen.getByText('panel kamera ocr')).toBeInTheDocument();
  singleHiddenWeb.unmount();

  frame({ showWeb: false, multi: true, ocr: <div>panel kamera ocr</div> });
  expect(screen.getByText('isi editor')).toBeInTheDocument();
  expect(screen.getByText('panel kamera ocr')).toBeInTheDocument();
});

test('panel ocr tetap terpasang saat panel web dibuka dan ditutup (Tunggal)', () => {
  let mounts = 0;
  function Ocr() {
    useEffect(() => {
      mounts += 1;
    }, []);
    return <div>panel kamera ocr</div>;
  }
  const { props, rerender } = frame({ showWeb: true, ocr: <Ocr /> });
  rerender(<WorkbenchFrame {...props} showWeb={false} />);
  expect(screen.queryByText('isi editor')).not.toBeInTheDocument();
  rerender(<WorkbenchFrame {...props} showWeb />);
  expect(screen.getByText('isi editor')).toBeInTheDocument();
  expect(screen.getByText('panel kamera ocr')).toBeInTheDocument();
  expect(mounts).toBe(1);
});
