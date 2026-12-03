import type { QcBridge } from '@countrylock/bridge-contract';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

const FAILED = 'Pembaruan aplikasi gagal. Coba lagi nanti.';

/**
 * Tombol "Perbarui aplikasi" (jembatan `app.update`): sibuk selama berjalan dan menampilkan pesan hasil dari proses
 * utama. Tetap sibuk bila aplikasi akan dimulai ulang. Galat jembatan hanya ditampilkan sebagai pesan umum.
 */
export function UpdateAppButton({ bridge, size }: { bridge: QcBridge; size?: 'sm' }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function update() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await bridge.app.update();
      setMessage(result.message);
      setBusy(result.status === 'restarting');
    } catch {
      setMessage(FAILED);
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size={size} disabled={busy} onClick={() => void update()}>
        <Download />
        {busy ? 'Memperbarui...' : 'Perbarui aplikasi'}
      </Button>
      {message ? (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      ) : null}
    </div>
  );
}
