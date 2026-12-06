import type { ReactNode } from 'react';

/**
 * Kerangka ruang kerja Country Lock: kontrol di kiri, pemantauan di kanan. Dua kolom lewat container query pada lebar
 * kerja >= 80 rem (bukan viewport: sidebar mengurangi lebar `<main>`); di bawahnya satu kolom dengan kontrol di atas.
 * Kolom kanan menempel di bawah bar headroom (`--headroom-offset` ditulis `HeadroomFrame`) dan setinggi sisa layar.
 *
 * Pembungkus luar adalah container, grid di dalamnya yang bereaksi: container query hanya berlaku pada keturunan
 * container, tidak pada elemen container itu sendiri.
 */
export function WorkbenchLayout({
  controls,
  monitoring,
}: {
  controls: ReactNode;
  monitoring: ReactNode;
}) {
  return (
    <div data-slot="workbench" className="@container/ws min-w-0">
      <div
        data-slot="workbench-grid"
        className="grid grid-cols-1 gap-4 @min-[80rem]/ws:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"
      >
        <div data-slot="workbench-controls" className="flex min-w-0 flex-col gap-4">
          {controls}
        </div>
        <div
          data-slot="workbench-monitoring"
          className="flex min-h-0 min-w-0 flex-col gap-4 @min-[80rem]/ws:sticky @min-[80rem]/ws:top-[var(--headroom-offset,0px)] @min-[80rem]/ws:h-[calc(100dvh-var(--headroom-offset,0px)-2*var(--main-pad,1rem))] @min-[80rem]/ws:self-start"
        >
          {monitoring}
        </div>
      </div>
    </div>
  );
}

/**
 * Daftar pemantauan di kolom kanan: pada lebar dua kolom menggulir sendiri di bawah penampil (penampil tidak pernah di
 * dalam area gulir); pada satu kolom mengalir biasa mengikuti halaman.
 */
export function MonitoringList({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="monitoring-list"
      className="flex min-w-0 flex-col gap-4 @min-[80rem]/ws:min-h-0 @min-[80rem]/ws:flex-1 @min-[80rem]/ws:overflow-y-auto"
    >
      {children}
    </div>
  );
}
