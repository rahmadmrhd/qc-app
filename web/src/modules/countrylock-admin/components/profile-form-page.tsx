import {
  type ClDriver,
  type ClMode,
  type ClNat,
  type ClProfile,
  countryLockBrandOf,
  SETTINGS_PATH,
} from '@shared/countrylock-bundle';
import { useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { PageContent } from '@/components/page/page-container';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { describeError } from '@/lib/api/describe-error';
import { isStaleSaveError } from '@/modules/sticker/lib/stale';
import { defaultProfile } from '../lib/default-settings';
import {
  CONNECT_OPTIONS,
  INJECT_STYLE_LABELS,
  missingBrandIds,
  saveRefusalText,
  settingsText,
  showsInjectStyle,
  upsertProfile,
  withDriver,
} from '../lib/profiles';
import { useBrandNames } from '../lib/use-brand-names';
import { type SettingsDocument, useSettingsDocument } from '../lib/use-settings-document';
import { useSaveFile } from '../queries';
import { BrandField } from './brand-field';
import { BrandNamesAlert } from './brand-names-alert';
import { SettingsGate } from './settings-gate';
import { StaleSettingsDialog } from './stale-settings-dialog';
import { TextField } from './text-field';

const FORM_ID = 'cl-profile-form';

const INJECT_STYLE_OPTIONS = (['mikrotik', 'ubiquiti'] as const).map((value) => ({
  value,
  label: INJECT_STYLE_LABELS[value],
}));

type OpenedDocument = Extract<SettingsDocument, { status: 'ready' }>;

/**
 * Form Tambah (`brandId` kosong) atau Ubah satu profil Merk. `settings.json` dibekukan saat form pertama siap: yang
 * dikirim adalah versi itu dengan hanya profil ini diganti, jadi simpanan orang lain sesudahnya ditolak sebagai data
 * usang dan tidak tertimpa.
 */
export function ProfileFormPage({ brandId }: { brandId?: string }) {
  const doc = useSettingsDocument();
  const stack = useStackNavigation();
  const [opened, setOpened] = useState<OpenedDocument | null>(null);
  /** Naik tiap muat ulang: form dipasang ulang dan isian lama dibuang. */
  const [generation, setGeneration] = useState(0);
  if (opened === null && doc.status === 'ready') setOpened(doc);

  const leave = () =>
    stack.pop(
      brandId === undefined
        ? { to: '/countrylock/profiles' }
        : { to: '/countrylock/profiles/$brandId', params: { brandId } },
    );

  if (opened === null) {
    if (doc.status === 'loading' || doc.status === 'ready') {
      return (
        <PageContent>
          <p className="text-sm text-muted-foreground">Memuat…</p>
        </PageContent>
      );
    }
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">Profil Merk</h1>
        {doc.status === 'error' ? (
          <Alert color="destructive">
            <AlertDescription>{describeError(doc.error)}</AlertDescription>
          </Alert>
        ) : (
          <SettingsGate status={doc.status} />
        )}
        <Button variant="outline" color="primary" onClick={leave}>
          Kembali
        </Button>
      </PageContent>
    );
  }

  const saved = opened.settings.profiles.find((profile) => profile.brandId === brandId);
  if (brandId !== undefined && !saved) {
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">Profil tidak ditemukan</h1>
        <Button
          variant="outline"
          color="primary"
          onClick={() => stack.pop({ to: '/countrylock/profiles' })}
        >
          Kembali ke daftar profil
        </Button>
      </PageContent>
    );
  }
  return (
    <ProfileForm
      key={generation}
      opened={opened}
      saved={saved}
      onLeave={leave}
      onSaved={(id) =>
        brandId === undefined
          ? stack.replace({ to: '/countrylock/profiles/$brandId', params: { brandId: id } })
          : leave()
      }
      onReload={async () => {
        if (!(await doc.refetch())) return;
        setOpened(null);
        setGeneration((current) => current + 1);
      }}
    />
  );
}

function ProfileForm({
  opened,
  saved,
  onLeave,
  onSaved,
  onReload,
}: {
  opened: OpenedDocument;
  /** Profil yang diubah; `undefined` = tambah. */
  saved: ClProfile | undefined;
  onLeave: () => void;
  onSaved: (brandId: string) => void;
  onReload: () => Promise<void>;
}) {
  const { settings, base } = opened;
  const save = useSaveFile();
  const [initial] = useState<ClProfile>(() => saved ?? defaultProfile('', 'mikrotik'));
  const [draft, setDraft] = useState<ClProfile>(initial);
  /** Pilihan "Cara inject" dari pengguna (hanya berarti selama field-nya tampil). */
  const [picked, setPicked] = useState<ClDriver | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [driverError, setDriverError] = useState<string | undefined>(undefined);
  const [stale, setStale] = useState(false);
  const [done, setDone] = useState(false);

  const takenBrandIds = new Set(settings.profiles.map((profile) => profile.brandId));
  const brandId = draft.brandId === '' ? null : draft.brandId;
  const brands = useBrandNames(settings.profiles.map((profile) => profile.brandId));
  const chosen = useBrandNames(brandId === null ? [] : [brandId]);
  const brandName = brandId === null ? null : (chosen.names.get(brandId) ?? null);
  const savedDriver = saved?.driver ?? null;
  const showsStyle = showsInjectStyle(brandName, savedDriver);
  const driver: ClDriver | null =
    brandName === null
      ? null
      : showsStyle
        ? (picked ?? savedDriver)
        : countryLockBrandOf(brandName);
  // Kredensial bawaan mengikuti cara inject yang berlaku (hanya nilai yang masih bawaan).
  if (driver !== null && driver !== draft.driver) setDraft(withDriver(draft, driver));

  const notFound = saved !== undefined && brands.ready && !brands.names.has(saved.brandId);
  const dirty = !done && JSON.stringify(draft) !== JSON.stringify(initial);
  useUnsavedChanges(dirty);

  const patch = (change: Partial<ClProfile>) => setDraft((current) => ({ ...current, ...change }));
  const patchMode = (key: 'single' | 'multi', change: Partial<ClMode>) =>
    setDraft((current) => ({
      ...current,
      modes: { ...current.modes, [key]: { ...current.modes[key], ...change } },
    }));
  const natEnabled = draft.nat.srcNat !== null || draft.nat.dstNat !== null;
  const toggleNat = (enabled: boolean) =>
    patch({
      nat: enabled
        ? {
            srcNat: draft.nat.srcNat ?? { dstAddress: '', outInterface: '', toAddresses: '' },
            dstNat: draft.nat.dstNat ?? { dstAddress: '', toAddresses: '' },
          }
        : { srcNat: null, dstNat: null },
    });
  const patchSrcNat = (change: Partial<NonNullable<ClNat['srcNat']>>) =>
    setDraft((current) => ({
      ...current,
      nat: {
        ...current.nat,
        srcNat: {
          ...(current.nat.srcNat ?? { dstAddress: '', outInterface: '', toAddresses: '' }),
          ...change,
        },
      },
    }));
  const patchDstNat = (change: Partial<NonNullable<ClNat['dstNat']>>) =>
    setDraft((current) => ({
      ...current,
      nat: {
        ...current.nat,
        dstNat: { ...(current.nat.dstNat ?? { dstAddress: '', toAddresses: '' }), ...change },
      },
    }));

  const submit = () => {
    setDriverError(undefined);
    if (brandId === null) return setError('Pilih Merk dulu.');
    if (brandName === null) {
      // Gagal dimuat sudah dijelaskan peringatan di atas form, beserta "Coba lagi".
      return setError(chosen.isError ? null : 'Nama Merk belum dimuat; coba lagi sebentar.');
    }
    if (driver === null) {
      setDriverError('Pilih Cara inject.');
      return setError(null);
    }
    const next = settingsText(upsertProfile(settings, { ...draft, driver }));
    if (!next.ok) return setError(next.error);
    setError(null);
    save.mutate(
      {
        path: SETTINGS_PATH,
        role: 'settings',
        text: next.text,
        message: `Profil ${brandName} ${saved ? 'diperbarui' : 'ditambahkan'}`,
        baseSeq: base.seq,
        expectedUpdatedAt: base.updatedAt,
      },
      {
        onSuccess: () => {
          setDone(true);
          toast.success(`Profil ${brandName} disimpan`);
          onSaved(brandId);
        },
        onError: (failure) => {
          if (isStaleSaveError(failure)) return setStale(true);
          const missing = missingBrandIds(settings.profiles, brands.names, brands.ready);
          setError(saveRefusalText(failure, missing.filter((id) => id !== brandId).length));
        },
      },
    );
  };

  const modeFields = (key: 'single' | 'multi') => {
    const mode = draft.modes[key];
    return (
      <FormSection title={key === 'single' ? 'Mode single' : 'Mode multi'}>
        {key === 'single' ? (
          <TextField
            id={`cl-profile-${key}-ip`}
            label={`IP target mode ${key}`}
            value={mode.ip}
            placeholder="Kosong = diisi saat inject"
            onChange={(value) => patchMode(key, { ip: value })}
          />
        ) : null}
        <TextField
          id={`cl-profile-${key}-server`}
          label={`IP server mode ${key}`}
          value={mode.ipServer}
          onChange={(value) => patchMode(key, { ipServer: value })}
        />
        <Select
          id={`cl-profile-${key}-via`}
          label={`Koneksi mode ${key}`}
          options={CONNECT_OPTIONS}
          value={mode.connectVia}
          onValueChange={(value) => patchMode(key, { connectVia: value as ClMode['connectVia'] })}
        />
        <TextField
          id={`cl-profile-${key}-bridge`}
          label={`Bridge mode ${key}`}
          value={mode.interfaceBridge}
          onChange={(value) => patchMode(key, { interfaceBridge: value })}
        />
      </FormSection>
    );
  };

  return (
    <>
      <FormPage
        formId={FORM_ID}
        title={saved ? 'Ubah profil Merk' : 'Tambah profil Merk'}
        onCancel={onLeave}
        submitting={save.isPending}
        submitDisabled={notFound || (saved !== undefined && !dirty)}
      >
        <form
          id={FORM_ID}
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {notFound ? (
            <Alert color="warning">
              <AlertDescription>
                Merk profil ini tidak ditemukan, jadi profilnya tidak dapat disimpan; hanya bisa
                dihapus.
              </AlertDescription>
            </Alert>
          ) : null}
          {brands.isError || chosen.isError ? (
            <BrandNamesAlert
              onRetry={() => {
                brands.retry();
                chosen.retry();
              }}
            />
          ) : null}
          {error === null ? null : (
            <Alert color="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <FormSection title="Merk">
            <BrandField
              id="cl-profile-brand"
              label="Merk"
              required
              value={brandId}
              exclude={takenBrandIds}
              disabled={saved !== undefined}
              onChange={(id) => {
                // Ganti Merk: cara inject dipilih ulang untuk Merk baru.
                setPicked(null);
                setDriverError(undefined);
                patch({ brandId: id ?? '' });
              }}
            />
            {showsStyle ? (
              <div className="space-y-1.5">
                <Select
                  id="cl-profile-driver"
                  label="Cara inject"
                  required
                  placeholder="Pilih cara inject"
                  options={INJECT_STYLE_OPTIONS}
                  value={driver ?? ''}
                  error={driverError}
                  onValueChange={(value) => {
                    setDriverError(undefined);
                    setPicked(value as ClDriver);
                  }}
                />
                <p className="text-sm text-muted-foreground">
                  Menentukan cara desktop memasang skrip, jadi perangkat Merk ini harus cocok dengan
                  pilihannya.
                </p>
              </div>
            ) : null}
          </FormSection>
          <FormSection title="Kredensial bawaan perangkat">
            <TextField
              id="cl-profile-web"
              label="Alamat web"
              value={draft.web}
              placeholder="https://{ip}/"
              onChange={(value) => patch({ web: value })}
            />
            <TextField
              id="cl-profile-username"
              label="Username"
              value={draft.username}
              onChange={(value) => patch({ username: value })}
            />
            <TextField
              id="cl-profile-password"
              label="Sandi"
              value={draft.password}
              onChange={(value) => patch({ password: value })}
            />
          </FormSection>
          {modeFields('single')}
          {modeFields('multi')}
          <FormSection title="NAT" columns={1}>
            <div className="flex items-center gap-2">
              <Checkbox
                id="cl-profile-nat-enabled"
                checked={natEnabled}
                onCheckedChange={(next) => toggleNat(next === true)}
              />
              <Label htmlFor="cl-profile-nat-enabled" className="font-normal">
                Profil ini perlu NAT
              </Label>
            </div>
            {natEnabled ? (
              <div className="space-y-6">
                <FormSection title="Src-NAT">
                  <TextField
                    id="cl-profile-nat-src-dst"
                    label="Dst Address (src-nat)"
                    value={draft.nat.srcNat?.dstAddress ?? ''}
                    onChange={(dstAddress) => patchSrcNat({ dstAddress })}
                  />
                  <TextField
                    id="cl-profile-nat-src-out"
                    label="Out Interface (src-nat)"
                    value={draft.nat.srcNat?.outInterface ?? ''}
                    onChange={(outInterface) => patchSrcNat({ outInterface })}
                  />
                  <TextField
                    id="cl-profile-nat-src-to"
                    label="To Addresses (src-nat)"
                    value={draft.nat.srcNat?.toAddresses ?? ''}
                    onChange={(toAddresses) => patchSrcNat({ toAddresses })}
                  />
                </FormSection>
                <FormSection title="Dst-NAT">
                  <TextField
                    id="cl-profile-nat-dst-dst"
                    label="Dst Address (dst-nat)"
                    value={draft.nat.dstNat?.dstAddress ?? ''}
                    onChange={(dstAddress) => patchDstNat({ dstAddress })}
                  />
                  <TextField
                    id="cl-profile-nat-dst-to"
                    label="To Addresses (dst-nat)"
                    value={draft.nat.dstNat?.toAddresses ?? ''}
                    onChange={(toAddresses) => patchDstNat({ toAddresses })}
                  />
                </FormSection>
              </div>
            ) : null}
          </FormSection>
        </form>
      </FormPage>
      <StaleSettingsDialog open={stale} onOpenChange={setStale} onReload={() => void onReload()} />
    </>
  );
}
