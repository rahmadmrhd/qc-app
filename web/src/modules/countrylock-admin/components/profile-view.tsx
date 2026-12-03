import type { ClMode, ClProfile, ClSettings } from '@shared/countrylock-bundle';
import { SETTINGS_PATH } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageContent } from '@/components/page/page-container';
import { DetailList, ViewPage, ViewSection } from '@/components/page/view-page';
import { ConfirmDeleteDialog } from '@/components/soft-delete/confirm-delete-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { describeError } from '@/lib/api/describe-error';
import { isStaleSaveError, STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import {
  CONNECT_OPTIONS,
  INJECT_STYLE_LABELS,
  missingBrandIds,
  removeProfiles,
  saveRefusalText,
  settingsText,
} from '../lib/profiles';
import { brandTitleOf, useBrandNames } from '../lib/use-brand-names';
import { type SettingsBase, useSettingsDocument } from '../lib/use-settings-document';
import { firmwaresQueryOptions, useSaveFile } from '../queries';
import { BrandNamesAlert } from './brand-names-alert';
import { SettingsGate } from './settings-gate';

function modeItems(mode: ClMode) {
  return [
    { label: 'IP server', value: mode.ipServer },
    {
      label: 'Koneksi',
      value: CONNECT_OPTIONS.find((option) => option.value === mode.connectVia)?.label,
    },
    { label: 'Bridge', value: mode.interfaceBridge },
  ];
}

/** Halaman baca satu profil Merk, dengan Ubah dan Hapus. */
export function ProfileView({ brandId }: { brandId: string }) {
  const doc = useSettingsDocument();
  const stack = useStackNavigation();
  const back = () => stack.pop({ to: '/countrylock/profiles' });

  if (doc.status === 'loading') {
    return (
      <PageContent>
        <p className="text-sm text-muted-foreground">Memuat…</p>
      </PageContent>
    );
  }
  if (doc.status !== 'ready') {
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">Profil Merk</h1>
        {doc.status === 'error' ? (
          <>
            <Alert color="destructive">
              <AlertDescription>{describeError(doc.error)}</AlertDescription>
            </Alert>
            <Button variant="outline" color="primary" onClick={doc.refetch}>
              Coba lagi
            </Button>
          </>
        ) : (
          <SettingsGate status={doc.status} />
        )}
      </PageContent>
    );
  }
  return (
    <ProfileDetail
      brandId={brandId}
      settings={doc.settings}
      base={doc.base}
      reload={doc.refetch}
      onBack={back}
      onEdit={() => stack.push({ to: '/countrylock/profiles/$brandId/edit', params: { brandId } })}
    />
  );
}

function ProfileDetail({
  brandId,
  settings,
  base,
  reload,
  onBack,
  onEdit,
}: {
  brandId: string;
  settings: ClSettings;
  base: SettingsBase;
  reload: () => void;
  onBack: () => void;
  onEdit: () => void;
}) {
  const brands = useBrandNames(settings.profiles.map((profile) => profile.brandId));
  const firmwares = useQuery(firmwaresQueryOptions());
  const save = useSaveFile();
  const [confirming, setConfirming] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const profile: ClProfile | undefined = settings.profiles.find(
    (candidate) => candidate.brandId === brandId,
  );

  if (!profile) {
    // Sesaat setelah dihapus dari halaman ini, sebelum kembali ke daftar.
    if (save.isSuccess) return null;
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">Profil tidak ditemukan</h1>
        <Button variant="outline" color="primary" onClick={onBack}>
          Kembali ke daftar profil
        </Button>
      </PageContent>
    );
  }

  const name = brandTitleOf(brands, brandId);
  const missing = missingBrandIds(settings.profiles, brands.names, brands.ready);
  const targetMissing = missing.includes(brandId);
  // Server menolak simpan selama masih ada Merk yang tidak ditemukan, jadi semua profil semacam itu dibuang sekaligus.
  const doomed = new Set(targetMissing ? missing : [brandId]);
  const own = firmwares.data?.filter((firmware) => firmware.brandId === brandId) ?? [];
  const doomedLabels = (firmwares.data ?? [])
    .filter((firmware) => doomed.has(firmware.brandId))
    .map((firmware) => firmware.label);

  // Hapus menunggu kedua daftar; bila gagal dimuat, katakan dan tawarkan muat ulang.
  const firmwaresFailed = firmwares.isError && firmwares.data === undefined;
  const loadFailure =
    brands.isError && firmwaresFailed
      ? 'Nama Merk dan daftar firmware gagal dimuat.'
      : brands.isError
        ? 'Nama Merk gagal dimuat.'
        : firmwaresFailed
          ? 'Daftar firmware gagal dimuat.'
          : null;
  const retryLoad = () => {
    brands.retry();
    if (firmwaresFailed) void firmwares.refetch();
  };

  const notes = [
    doomed.size > 1
      ? `Semua ${doomed.size} profil yang Merk-nya tidak ditemukan ikut dibuang, karena server menolak menyimpan selama masih ada satu.`
      : null,
    firmwares.data === undefined
      ? null
      : doomedLabels.length > 0
        ? `Firmware Merk ini: ${doomedLabels.join(', ')}. Terbitkan akan menolak selama profilnya tidak ada.`
        : 'Tidak ada firmware untuk Merk ini.',
  ].filter((note) => note !== null);

  const remove = () => {
    const next = settingsText(removeProfiles(settings, doomed));
    if (!next.ok) {
      setRefusal(next.error);
      setConfirming(false);
      return;
    }
    setRefusal(null);
    save.mutate(
      {
        path: SETTINGS_PATH,
        role: 'settings',
        text: next.text,
        message: targetMissing
          ? `${doomed.size} profil tanpa Merk dihapus`
          : `Profil ${name} dihapus`,
        baseSeq: base.seq,
        expectedUpdatedAt: base.updatedAt,
      },
      {
        onSuccess: () => {
          setConfirming(false);
          onBack();
          toast.success('Profil dihapus');
        },
        onError: (error) => {
          setConfirming(false);
          if (isStaleSaveError(error)) {
            toast.error(STALE_SAVE_MESSAGE);
            reload();
          } else {
            setRefusal(saveRefusalText(error, missing.filter((id) => !doomed.has(id)).length));
          }
        },
      },
    );
  };

  return (
    <>
      <ViewPage
        title={name}
        actionItems={[
          {
            id: 'edit',
            primary: true,
            action: 'edit',
            label: 'Ubah',
            // Profil tanpa Merk tak dapat disimpan; hanya bisa dihapus.
            hidden: targetMissing,
            onSelect: onEdit,
          },
          {
            id: 'delete',
            action: 'delete',
            busy: save.isPending,
            onSelect: () => {
              setRefusal(null);
              setConfirming(true);
            },
          },
        ]}
        banner={
          <>
            {refusal === null ? null : (
              <Alert color="destructive">
                <AlertDescription>{refusal}</AlertDescription>
              </Alert>
            )}
            {brands.isError ? <BrandNamesAlert onRetry={brands.retry} /> : null}
          </>
        }
      >
        <ViewSection title="Kredensial bawaan perangkat">
          <DetailList
            items={[
              { label: 'Merk', value: name },
              { label: 'Cara inject', value: INJECT_STYLE_LABELS[profile.driver] },
              { label: 'Alamat web', value: <span className="break-all">{profile.web}</span> },
              { label: 'Username', value: profile.username || null },
              { label: 'Sandi', value: profile.password || null },
            ]}
          />
        </ViewSection>
        <ViewSection title="Mode single">
          <DetailList
            items={[
              { label: 'IP target', value: profile.modes.single.ip || 'Diisi saat inject' },
              ...modeItems(profile.modes.single),
            ]}
          />
        </ViewSection>
        <ViewSection title="Mode multi">
          <DetailList items={modeItems(profile.modes.multi)} />
        </ViewSection>
        <ViewSection title="Firmware">
          {firmwaresFailed ? (
            <div className="space-y-2">
              <p className="text-sm text-destructive-text">{describeError(firmwares.error)}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                color="primary"
                onClick={() => void firmwares.refetch()}
              >
                Coba lagi
              </Button>
            </div>
          ) : firmwares.data === undefined ? (
            <p className="text-sm text-muted-foreground">Memuat…</p>
          ) : own.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada firmware untuk Merk ini.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {own.map((firmware) => (
                <li key={firmware.id}>
                  <span className="font-medium">{firmware.code}</span>{' '}
                  <span className="text-muted-foreground">{firmware.label}</span>
                </li>
              ))}
            </ul>
          )}
        </ViewSection>
      </ViewPage>
      <ConfirmDeleteDialog
        open={confirming}
        onOpenChange={setConfirming}
        count={doomed.size}
        subject={targetMissing ? 'profil' : `profil ${name}`}
        consequence="Profil dibuang dari settings.json; versi sebelumnya tetap ada di Riwayat berkasnya."
        usage={notes.join(' ')}
        blockedReason={
          brands.ready && firmwares.data !== undefined
            ? undefined
            : (loadFailure ?? 'Nama Merk dan daftar firmware masih dimuat.')
        }
        onRetry={loadFailure === null ? undefined : retryLoad}
        onConfirm={remove}
        busy={save.isPending}
      />
    </>
  );
}
