import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { ControlPanel, ControlSection } from './control-panel';

describe('ControlSection', () => {
  test('klik judul memanggil onToggle; aria-expanded mengikuti open; isi tersembunyi saat open=false', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <ControlSection id="sec" title="Judul" open={false} onToggle={onToggle}>
        <p>Isi bagian</p>
      </ControlSection>,
    );
    const trigger = screen.getByRole('button', { name: 'Judul' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Isi bagian')).not.toBeInTheDocument();

    rerender(
      <ControlSection id="sec" title="Judul" open onToggle={onToggle}>
        <p>Isi bagian</p>
      </ControlSection>,
    );
    expect(screen.getByRole('button', { name: 'Judul' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Isi bagian')).toBeInTheDocument();
  });

  test('klik judul memanggil onToggle', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(
      <ControlSection id="sec" title="Judul" open={false} onToggle={onToggle}>
        <p>Isi</p>
      </ControlSection>,
    );
    await user.click(screen.getByRole('button', { name: 'Judul' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  test('badge dan action tampil di luar tombol judul (tidak bersarang dalam elemen interaktif yang sama)', async () => {
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <ControlSection
        id="sec"
        title="Judul"
        open
        onToggle={vi.fn()}
        badge={<span>3 antrean</span>}
        action={
          <button type="button" onClick={onAction}>
            Tambah
          </button>
        }
      >
        <p>Isi</p>
      </ControlSection>,
    );
    expect(screen.getByText('3 antrean')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tambah' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe('ControlPanel', () => {
  function renderPanel(onHide = vi.fn()) {
    return render(
      <ControlPanel
        sections={{
          target: <div data-testid="target">Field target</div>,
          targetTitle: 'Perangkat target',
          credentials: <div data-testid="credentials">Kredensial</div>,
        }}
        footer={<button type="button">Inject</button>}
        onHide={onHide}
      />,
    );
  }

  test('footer (tombol Inject) selalu terlihat, di luar bagian yang dapat dilipat', () => {
    renderPanel();
    expect(screen.getByRole('button', { name: 'Inject' })).toBeInTheDocument();
  });

  test('tombol sembunyikan memanggil onHide', async () => {
    const onHide = vi.fn();
    const user = userEvent.setup();
    renderPanel(onHide);
    await user.click(screen.getByRole('button', { name: 'Sembunyikan panel kontrol' }));
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  test('merender kedua bagian (target berjudul targetTitle, Kredensial)', () => {
    renderPanel();
    expect(screen.getByRole('button', { name: 'Perangkat target' })).toBeInTheDocument();
    expect(screen.getByTestId('target')).toBeInTheDocument();
    expect(screen.getByTestId('credentials')).toBeInTheDocument();
  });
});

test('melipat bagian target tidak melepas isinya (footer Multi bergantung padanya)', async () => {
  const user = userEvent.setup();
  render(
    <ControlPanel
      sections={{ target: <p>Isi target</p>, targetTitle: 'Konfigurasi batch', credentials: null }}
      footer={null}
      onHide={vi.fn()}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Konfigurasi batch' }));
  expect(screen.getByText('Isi target').closest('[data-state="closed"]')).not.toBeNull();
});
