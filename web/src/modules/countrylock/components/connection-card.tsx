import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { UseNetwork } from '../use-network';
import type { UseRouter } from '../use-router';
import { NetworkCard } from './network-card';
import { RouterCard } from './router-card';

/** Sama dengan syarat tampil di `NetworkCard`/`RouterCard`: didukung jembatan, status ada, dan sudah ada bundel. */
function networkVisible(network: UseNetwork): boolean {
  return (
    network.supported && network.status !== null && network.status.verdict.kind !== 'no-bundle'
  );
}

function routerVisible(router: UseRouter): boolean {
  return router.supported && router.status !== null && router.status.verdict.kind !== 'no-bundle';
}

/**
 * Satu kartu "Koneksi" untuk jaringan komputer dan router jump (menggantikan dua kartu besar yang bertumpuk). Tiap bagian
 * ringkas saat sehat dan melebar saat butuh perhatian. Tidak tampil bila keduanya tak tampil (jembatan lama atau belum ada
 * bundel).
 */
export function ConnectionCard({ network, router }: { network: UseNetwork; router: UseRouter }) {
  const showNetwork = networkVisible(network);
  const showRouter = routerVisible(router);
  if (!showNetwork && !showRouter) return null;

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>Koneksi</CardTitle>
      </CardHeader>
      <CardContent className="divide-y">
        {showNetwork ? <NetworkCard network={network} /> : null}
        {showRouter ? <RouterCard router={router} /> : null}
      </CardContent>
    </Card>
  );
}
