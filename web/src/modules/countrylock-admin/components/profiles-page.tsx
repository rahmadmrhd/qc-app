import type { ClProfile } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { type DataColumn, DataTable, LinkCell } from '@/components/data-table';
import { ListPage } from '@/components/page/list-page';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { INJECT_STYLE_LABELS } from '../lib/profiles';
import { brandTitleOf, useBrandNames } from '../lib/use-brand-names';
import { useSettingsDocument } from '../lib/use-settings-document';
import { firmwaresQueryOptions } from '../queries';
import { BrandNamesAlert } from './brand-names-alert';
import { SettingsGate } from './settings-gate';

/** Daftar profil per Merk (isi `settings.json`): Merk, cara inject, alamat web, dan jumlah firmware. */
export function ProfilesPage() {
  const doc = useSettingsDocument();
  const stack = useStackNavigation();
  const profiles = doc.status === 'ready' ? doc.settings.profiles : [];
  const brands = useBrandNames(profiles.map((profile) => profile.brandId));
  const firmwares = useQuery(firmwaresQueryOptions());
  const firmwareCount = (brandId: string) =>
    firmwares.data?.filter((firmware) => firmware.brandId === brandId).length;

  const columns: DataColumn<ClProfile>[] = [
    {
      id: 'brand',
      header: 'Merk',
      mobile: 'title',
      cell: (profile) => (
        <LinkCell to="/countrylock/profiles/$brandId" params={{ brandId: profile.brandId }}>
          {brandTitleOf(brands, profile.brandId)}
        </LinkCell>
      ),
    },
    { id: 'driver', header: 'Cara inject', cell: (profile) => INJECT_STYLE_LABELS[profile.driver] },
    {
      id: 'web',
      header: 'Alamat web',
      cell: (profile) => <span className="break-all">{profile.web}</span>,
    },
    {
      id: 'firmware',
      header: 'Firmware',
      align: 'right',
      cell: (profile) => firmwareCount(profile.brandId) ?? (firmwares.isError ? '—' : '…'),
    },
  ];

  return (
    <ListPage
      title="Profil Merk"
      count={profiles.length > 0 ? `${profiles.length} profil` : undefined}
      createAction={
        doc.status === 'ready'
          ? {
              label: 'Tambah profil',
              onClick: () => stack.push({ to: '/countrylock/profiles/new' }),
            }
          : undefined
      }
    >
      {doc.status === 'missing' || doc.status === 'legacy' || doc.status === 'broken' ? (
        <SettingsGate status={doc.status} />
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            Satu profil per Merk: cara inject, kredensial bawaan perangkat, dan mode. Perubahan
            dipakai desktop setelah bundel diterbitkan.
          </p>
          {brands.isError ? (
            <div className="mb-3">
              <BrandNamesAlert onRetry={brands.retry} />
            </div>
          ) : null}
          <DataTable
            rows={profiles}
            rowKey={(profile) => profile.brandId}
            columns={columns}
            label="Daftar profil Merk"
            rowTo={(profile) => ({
              to: '/countrylock/profiles/$brandId',
              params: { brandId: profile.brandId },
            })}
            empty="Belum ada profil. Tambah profil untuk Merk yang dipakai Country Lock."
            isLoading={doc.status === 'loading'}
            isError={doc.status === 'error'}
            onRetry={doc.refetch}
          />
        </>
      )}
    </ListPage>
  );
}
