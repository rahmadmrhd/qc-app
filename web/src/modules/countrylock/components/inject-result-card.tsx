import type { DeviceInfo } from '@countrylock/device-info';
import { Ban, CircleCheck, CircleX, Eye } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatStamp } from '@/lib/format-stamp';
import { cn } from '@/lib/utils';
import type { InjectLastResult } from '../use-country-lock';

const STATUS: Record<
  InjectLastResult['outcome'],
  { label: string; tone: string; icon: ReactNode }
> = {
  success: { label: 'Berhasil', tone: 'text-success-text', icon: <CircleCheck /> },
  failed: { label: 'Gagal', tone: 'text-destructive-text', icon: <CircleX /> },
  cancelled: { label: 'Dibatalkan', tone: 'text-warning-text', icon: <Ban /> },
};

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm break-all">{value === '' ? '-' : value}</dd>
    </div>
  );
}

/**
 * Kartu "Hasil inject" (mode tunggal): hasil inject terakhir sejak halaman dibuka, yang tetap terlihat setelah dialog
 * progres ditutup. Status selalu berupa teks; warna dan ikon hanya penegas. Rincian perangkat diambil dari salinan di
 * `result.device`; tanpa salinan jatuh ke `info` dan `address` (perangkat yang sedang terbaca).
 */
export function InjectResultCard({
  result,
  info,
  address = '',
  onView,
  viewDisabled = false,
}: {
  result: InjectLastResult | null;
  info: DeviceInfo | null;
  /** Alamat perangkat mode tunggal dari bundel (kosong = tak ditampilkan di rincian). */
  address?: string;
  /** Membuka halaman web perangkat di penampil; tombol hanya ada bila diberikan. */
  onView?: () => void;
  viewDisabled?: boolean;
}) {
  const status = result ? STATUS[result.outcome] : null;
  // Salinan saat inject dimulai menang atas info langsung (yang dibersihkan hook setelah sukses).
  const facts = result?.device ?? (info ? { ...info, address } : null);
  return (
    <Card className="w-full">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Hasil inject</CardTitle>
        {onView ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            disabled={viewDisabled}
            onClick={onView}
          >
            <Eye />
            Lihat perangkat
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {result && status ? (
          <div role="status" className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span
                className={cn(
                  'flex items-center gap-1.5 text-sm font-medium [&_svg]:size-4',
                  status.tone,
                )}
              >
                <span aria-hidden="true">{status.icon}</span>
                {status.label}
              </span>
              <span className="text-xs text-muted-foreground">
                {formatStamp(new Date(result.at).toISOString())}
              </span>
            </div>
            {result.message ? <p className="text-sm break-words">{result.message}</p> : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Belum ada inject pada sesi ini</p>
        )}
        {facts ? (
          <dl className="grid grid-cols-2 gap-3 rounded-md border p-3">
            <Fact label="Model" value={facts.model} />
            <Fact label="Serial" value={facts.serial} />
            <Fact label="Negara" value={facts.country} />
            <Fact label="Alamat" value={facts.address} />
          </dl>
        ) : null}
      </CardContent>
    </Card>
  );
}
