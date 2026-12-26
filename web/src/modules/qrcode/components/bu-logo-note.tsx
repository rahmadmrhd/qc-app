import { formatBuLabel } from '@shared/business-units';
import type { BusinessUnitOptionDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { businessUnitLinkAccess } from '@/lib/link-access';
import { useOpenLinkProps } from '@/lib/open-link';
import { BuLogo } from '@/modules/access/components/bu-logo';
import { meQueryOptions } from '@/modules/auth/queries';

/** Keterangan logo QR: hanya-baca, karena logo ditentukan Business Unit milik konfigurasi default. */
export function BuLogoNote({
  logoFileId,
  unit,
  loading = false,
}: {
  /** Logo yang akan tampil di QR; '' = tanpa logo. */
  logoFileId: string;
  /** BU penentu logo; `undefined` = tanpa konfigurasi default ber-BU (atau BU-nya sudah dihapus). */
  unit: BusinessUnitOptionDto | undefined;
  loading?: boolean;
}) {
  const me = useQuery(meQueryOptions()).data;
  const openLinkProps = useOpenLinkProps();
  const href = unit ? businessUnitLinkAccess(me).openBusinessUnitHref?.(unit.id) : undefined;
  const fallback = logoFileId ? 'Logo tersimpan tetap dipakai.' : 'QR dibuat tanpa logo.';
  return (
    <div className="flex flex-wrap items-center gap-3">
      {logoFileId ? <BuLogo id={logoFileId} alt="Logo QR" className="size-16" /> : null}
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        {loading ? (
          <p className="text-muted-foreground">Memuat logo Business Unit…</p>
        ) : unit ? (
          <>
            <p>
              Logo mengikuti Business Unit{' '}
              <span className="font-medium">{formatBuLabel(unit)}</span>.
            </p>
            {unit.logoFileId ? null : (
              <p className="text-warning-text">
                Business Unit ini belum punya logo. Tambahkan di Akses &gt; Business Unit.{' '}
                {fallback}
              </p>
            )}
            {href ? (
              <a
                href={href}
                {...openLinkProps(href)}
                className="inline-block text-primary-text underline underline-offset-4 touch:min-h-11 touch:py-3"
              >
                Buka Business Unit
              </a>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground">
            Logo mengikuti Business Unit konfigurasi default. {fallback}
          </p>
        )}
      </div>
    </div>
  );
}
