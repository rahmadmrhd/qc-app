import { Camera, Check, CircleAlert, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const STAMP_STATUS = {
  processing: { Icon: LoaderCircle, className: 'size-3 animate-spin', text: 'masih diproses' },
  done: { Icon: Check, className: 'size-3', text: 'selesai' },
  problem: { Icon: TriangleAlert, className: 'size-3 text-warning-text', text: 'bermasalah' },
} as const;

/**
 * Penanda entri yang punya foto bukti QC (daftar, kepala detail, dan kartu riwayat). `status` (daftar) mengganti ikon
 * kamera dengan keadaan capnya.
 */
export function ProofBadge({ status }: { status?: keyof typeof STAMP_STATUS }) {
  const state = status ? STAMP_STATUS[status] : null;
  const Icon = state?.Icon ?? Camera;
  return (
    <Badge variant="outline" color="primary" className="gap-1">
      <Icon aria-hidden className={state?.className ?? 'size-3'} />
      Bukti foto QC
      {state ? <span className="sr-only">{` (${state.text})`}</span> : null}
    </Badge>
  );
}

/**
 * Penanda entri yang foto bukti QC-nya gagal diproses ("Foto bermasalah"); dipasang berdampingan dengan `ProofBadge`
 * bila `proofProblemCount > 0`. Jumlahnya dibaca pembaca layar lewat `title`/teks tersembunyi.
 */
export function ProofProblemBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <Badge color="destructive" variant="soft" className="gap-1">
      <CircleAlert aria-hidden className="size-3" />
      Foto bermasalah
      <span className="sr-only">{` (${count})`}</span>
    </Badge>
  );
}
