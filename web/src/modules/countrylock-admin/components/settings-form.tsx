import { type ClSettings, SETTINGS_PATH } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { PageContent } from '@/components/page/page-container';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api/describe-error';
import { isStaleSaveError } from '@/modules/sticker/lib/stale';
import { defaultSettings } from '../lib/default-settings';
import { missingBrandIds, saveRefusalText, settingsText } from '../lib/profiles';
import { readServerSettings } from '../lib/server-settings';
import { useBrandNames } from '../lib/use-brand-names';
import { fileQueryOptions, filesQueryOptions, useSaveFile } from '../queries';
import { RouterDesiredFields } from './router-desired-fields';
import { StaleSettingsDialog } from './stale-settings-dialog';
import { TextField } from './text-field';

const FORM_ID = 'cl-settings-form';
/** Bentuk isian form: angka prefix disimpan sebagai teks agar dapat dikosongkan saat mengetik. */
interface Values {
  settings: ClSettings;
  prefix: string;
}

interface Base {
  seq: number;
  updatedAt: string;
}

function toValues(settings: ClSettings): Values {
  return { settings, prefix: String(settings.network.prefixLength) };
}

/** Merakit `settings.json` kanonik dari isian; memvalidasi lewat parser yang sama dengan server. */
function toCanonical(values: Values): { ok: true; text: string } | { ok: false; error: string } {
  const prefix = values.prefix.trim() === '' ? Number.NaN : Number(values.prefix);
  return settingsText({
    ...values.settings,
    network: { ...values.settings.network, prefixLength: prefix },
  });
}

export interface SettingsFormProps {
  onCancel: () => void;
  /** Dipanggil setelah `settings.json` tersimpan. */
  onDone: () => void;
}

/**
 * Form Pengaturan Router (`FormPage`): router jump dan jaringan komputer (profil per Merk diatur di halaman Profil dan
 * diteruskan apa adanya). Disimpan sebagai
 * `settings.json` kanonik (role `settings`) lewat `clFiles.save` dengan `baseSeq` + `If-Match`; isian divalidasi oleh
 * `parseSettingsFile` yang sama dengan server. Kredensial router tampil apa adanya (keputusan pemilik: bukan rahasia
 * terhadap admin Country Lock). Bila orang lain menyimpan lebih dulu (412) isian TIDAK ditimpa.
 */
export function SettingsForm({ onCancel, onDone }: SettingsFormProps) {
  const list = useQuery(filesQueryOptions());
  const entry = list.data?.find((file) => file.role === 'settings' && !file.removed);
  const detail = useQuery({ ...fileQueryOptions(entry?.id ?? ''), enabled: entry !== undefined });
  const save = useSaveFile();
  const [values, setValues] = useState<Values | null>(null);
  const [initial, setInitial] = useState('');
  const [base, setBase] = useState<Base | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const dirty = values !== null && JSON.stringify(values) !== initial;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useUnsavedChanges(dirty);

  const missing = list.isSuccess && entry === undefined;
  const parsedServer =
    detail.isSuccess && detail.data.text !== null ? readServerSettings(detail.data.text) : null;
  const corruptReason = !detail.isSuccess
    ? null
    : parsedServer === null
      ? 'berkas bukan teks'
      : parsedServer.kind === 'bad'
        ? parsedServer.reason
        : null;
  const corrupt = corruptReason !== null;

  // Profil yang Merk-nya tak ditemukan membuat server menolak simpan; dipakai untuk menyarankan penghapusannya.
  const profiles = values?.settings.profiles ?? [];
  const brands = useBrandNames(profiles.map((profile) => profile.brandId));

  // Memasang versi server ke form saat pertama dimuat dan saat berubah selama belum ada suntingan lokal.
  useEffect(() => {
    if (dirtyRef.current) return;
    if (missing) {
      const next = toValues(defaultSettings());
      setValues(next);
      setInitial(JSON.stringify(next));
      setBase(null);
      setLegacy(false);
      return;
    }
    const file = detail.data;
    if (!file || file.text === null) return;
    const parsed = readServerSettings(file.text);
    if (parsed.kind === 'bad') return;
    const next = toValues(parsed.settings);
    setValues(next);
    setInitial(JSON.stringify(next));
    setBase({ seq: file.headRev, updatedAt: file.updatedAt });
    setLegacy(parsed.kind === 'legacy');
  }, [missing, detail.data]);

  if (list.isPending || (entry !== undefined && detail.isPending)) {
    return (
      <PageContent>
        <p className="text-sm text-muted-foreground">Memuat…</p>
      </PageContent>
    );
  }
  if (list.isError || detail.isError || corrupt) {
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">Pengaturan Router</h1>
        <Alert color="destructive">
          <AlertDescription>
            {corrupt
              ? `${SETTINGS_PATH} di server tidak dapat dibaca (${corruptReason}). Kembalikan revisi yang sehat lewat tab Riwayat berkas settings.json di Berkas Country Lock sebelum memakai form ini.`
              : describeError(list.error ?? detail.error)}
          </AlertDescription>
        </Alert>
        <Button variant="outline" color="primary" onClick={onCancel}>
          Kembali
        </Button>
      </PageContent>
    );
  }
  if (values === null) return null;

  const { settings } = values;
  const patch = (fn: (draft: ClSettings) => ClSettings) =>
    setValues({ ...values, settings: fn(settings) });
  const submit = () => {
    const canonical = toCanonical(values);
    if (!canonical.ok) {
      setError(canonical.error);
      return;
    }
    setError(null);
    save.mutate(
      {
        path: SETTINGS_PATH,
        role: 'settings',
        text: canonical.text,
        message: 'Pengaturan router diperbarui',
        ...(base ? { baseSeq: base.seq, expectedUpdatedAt: base.updatedAt } : {}),
      },
      {
        onSuccess: () => {
          setLegacy(false);
          setInitial(JSON.stringify(values));
          toast.success('Pengaturan router disimpan');
          onDone();
        },
        onError: (failure) => {
          if (isStaleSaveError(failure)) setStale(true);
          else {
            const missingBrands = missingBrandIds(profiles, brands.names, brands.ready);
            setError(saveRefusalText(failure, missingBrands.length));
          }
        },
      },
    );
  };

  const reload = async () => {
    const fresh = await detail.refetch();
    const file = fresh.data;
    const parsed = file?.text ? readServerSettings(file.text) : null;
    if (file && parsed !== null && parsed.kind !== 'bad') {
      const next = toValues(parsed.settings);
      setValues(next);
      setInitial(JSON.stringify(next));
      setBase({ seq: file.headRev, updatedAt: file.updatedAt });
      setLegacy(parsed.kind === 'legacy');
      setError(null);
    }
    setStale(false);
  };

  const fields = (
    <div className="space-y-6">
      <FormSection title="Router jump">
        <TextField
          id="cl-router-ip"
          label="Alamat router jump"
          value={settings.router.ip}
          onChange={(value) =>
            patch((draft) => ({ ...draft, router: { ...draft.router, ip: value } }))
          }
        />
        <TextField
          id="cl-router-bridge"
          label="Nama bridge router"
          value={settings.router.interfaceBridge}
          onChange={(value) =>
            patch((draft) => ({ ...draft, router: { ...draft.router, interfaceBridge: value } }))
          }
        />
        <TextField
          id="cl-router-username"
          label="Username router"
          value={settings.router.username}
          onChange={(value) =>
            patch((draft) => ({ ...draft, router: { ...draft.router, username: value } }))
          }
        />
        <TextField
          id="cl-router-password"
          label="Sandi router"
          value={settings.router.password}
          onChange={(value) =>
            patch((draft) => ({ ...draft, router: { ...draft.router, password: value } }))
          }
        />
      </FormSection>
      <FormSection title="Jaringan komputer">
        <TextField
          id="cl-network-ip"
          label="IP komputer"
          value={settings.network.computerIp}
          onChange={(value) =>
            patch((draft) => ({ ...draft, network: { ...draft.network, computerIp: value } }))
          }
        />
        <TextField
          id="cl-network-prefix"
          label="Panjang prefix jaringan"
          value={values.prefix}
          placeholder="24"
          onChange={(value) => setValues({ ...values, prefix: value })}
        />
      </FormSection>
      <FormSection title="Konfigurasi Router" columns={1}>
        <RouterDesiredFields
          value={settings.routerDesired}
          network={settings.network}
          onChange={(routerDesired) => patch((draft) => ({ ...draft, routerDesired }))}
        />
      </FormSection>
    </div>
  );

  return (
    <>
      <FormPage
        formId={FORM_ID}
        title="Pengaturan Router"
        onCancel={onCancel}
        submitting={save.isPending}
        submitDisabled={!dirty && base !== null && !legacy}
      >
        <form
          id={FORM_ID}
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {legacy ? (
            <Alert color="info">
              <AlertDescription>
                Pengaturan masih skema lama. Router dan jaringan dipakai ulang; Simpan untuk memakai
                skema baru, lalu tambah profil per Merk di halaman Profil. Isi di server belum
                berubah sampai Anda menyimpan.
              </AlertDescription>
            </Alert>
          ) : null}
          {missing ? (
            <Alert color="info">
              <AlertDescription>
                {SETTINGS_PATH} belum ada. Form berisi nilai bawaan; sesuaikan dengan jaringan
                sebenarnya lalu Simpan.
              </AlertDescription>
            </Alert>
          ) : null}
          {error === null ? null : (
            <Alert color="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {fields}
        </form>
      </FormPage>
      <StaleSettingsDialog open={stale} onOpenChange={setStale} onReload={() => void reload()} />
    </>
  );
}
