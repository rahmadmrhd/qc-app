// Status kosong kolom tengah ruang kerja Tunggal: dirender saat Panel web dan Panel bawah sama-sama disembunyikan,
// supaya operator tidak dibiarkan dengan kolom kosong tanpa jalan keluar (§5.3 keputusan perancang (g)). Tanpa
// saling-kunci antar toggle Layout — konsisten dengan tiga bendera lain yang bisa dikombinasikan bebas.

import { Button } from '@/components/ui/button';

export interface EmptyWorkbenchProps {
  onShowWeb(): void;
  onShowBottom(): void;
}

export function EmptyWorkbench(p: EmptyWorkbenchProps) {
  return (
    <div
      data-slot="workbench-empty"
      className="flex h-full min-h-0 flex-col items-center justify-center gap-3 p-6 text-center text-muted-foreground"
    >
      <p>Semua panel tersembunyi.</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" variant="outline" color="secondary" onClick={p.onShowWeb}>
          Tampilkan Panel web
        </Button>
        <Button type="button" variant="outline" color="secondary" onClick={p.onShowBottom}>
          Tampilkan Panel bawah
        </Button>
      </div>
    </div>
  );
}
