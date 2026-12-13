// Proxy dev Vite ke server lokal (dipakai `web/vite.config.ts`; bukan bagian aplikasi yang dibangun). Diimpor lewat
// jalur relatif karena pemuat konfigurasi Vite tidak mengenal alias `@shared`.
import type { ProxyOptions } from 'vite';
import { DEV_PEER_HEADER } from '../../../shared/dev-peer.ts';

interface PeerRequest {
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string | undefined };
}

/** Cap alamat peminta asli. SELALU menimpa nilai kiriman klien; alamat tak diketahui ditolak server. */
export function stampDevPeer(req: PeerRequest): void {
  req.headers[DEV_PEER_HEADER] = req.socket.remoteAddress ?? 'unknown';
}

/**
 * Cap dipasang di `bypass` (berjalan untuk setiap permintaan sebelum diteruskan), bukan di event `proxyReq`, yang
 * dapat terlewat pada permintaan ber-`Expect`. `changeOrigin` ditulis eksplisit: bentuk objek bawaannya `false`.
 */
export function devProxy(target: string): Record<string, ProxyOptions> {
  const entry = (): ProxyOptions => ({
    target,
    changeOrigin: true,
    bypass: (req) => {
      stampDevPeer(req);
    },
  });
  return { '/api': entry(), '/auth': entry(), '/sync': entry() };
}
