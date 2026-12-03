import {
  type ClDriver,
  type ClMode,
  type ClProfile,
  type ClSettings,
  parseSettingsFile,
  readRouterNetwork,
  SETTINGS_PATH,
} from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { FormTabs } from '@/components/page/form-tabs';
import { PageContent } from '@/components/page/page-container';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeError } from '@/lib/api/describe-error';
import { isStaleSaveError } from '@/modules/sticker/lib/stale';
import { defaultProfile, defaultSettings } from '../lib/default-settings';
import { DRIVER_OPTIONS } from '../lib/labels';
import {
  brandOptionsQueryOptions,
  fileQueryOptions,
  filesQueryOptions,
  useSaveFile,
} from '../queries';
import { BrandField } from './brand-field';

const FORM_ID = 'cl-settings-form';
/** Batas id pada `clBrands.options` (nama tab profil diresolusi sekali jalan). */
const NAME_IDS_MAX = 20;
const CONNECT_OPTIONS = [
  { value: 'Target', label: 'Langsung ke target' },
  { value: 'Server', label: 'Lewat server' },
];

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

/** `settings.json` di server: skema 2 (siap pakai), skema 1 yang belum terupgrade, atau tak terbaca. */
type ServerSettings =
  | { kind: 'ok'; settings: ClSettings }
  | { kind: 'legacy'; settings: ClSettings }
  | { kind: 'bad'; reason: string };

function isSchema1(text: string): boolean {
  try {
    return (JSON.parse(text) as { schema?: unknown }).schema === 1;
  } catch {
    return false;
  }
}

function readServerSettings(text: string): ServerSettings {
  const parsed = parseSettingsFile(text);
  if (parsed.ok) return { kind: 'ok', settings: parsed.settings };
  if (isSchema1(text)) {
    // Skema lama: router dan jaringan dipakai ulang, profil Merk dimulai kosong; tak ditulis sampai admin menekan Simpan.
    const network = readRouterNetwork(text);
    if (network !== null) {
      return { kind: 'legacy', settings: { schema: 2, ...network, profiles: [] } };
    }
  }
  return { kind: 'bad', reason: parsed.error };
}

/** Merakit `settings.json` kanonik dari isian; memvalidasi lewat parser yang sama dengan server. */
function toCanonical(values: Values): { ok: true; text: string } | { ok: false; error: string } {
  const prefix = values.prefix.trim() === '' ? Number.NaN : Number(values.prefix);
  const candidate = {
    ...values.settings,
    network: { ...values.settings.network, prefixLength: prefix },
  };
  const parsed = parseSettingsFile(JSON.stringify(candidate));
  if (!parsed.ok) return parsed;
  return { ok: true, text: `${JSON.stringify(parsed.settings, null, 2)}\n` };
}

function TextField({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-label={label}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export interface SettingsFormProps {
  onCancel: () => void;
  /** Dipanggil setelah `settings.json` tersimpan. */
  onDone: () => void;
}

/**
 * Form Pengaturan Router (`FormPage`): router jump, jaringan komputer, dan profil per Merk (kredensial dan mode). Disimpan sebagai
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
  const [tab, setTab] = useState('router');
  const [newBrand, setNewBrand] = useState<string | null>(null);
  const [newDriver, setNewDriver] = useState<ClDriver>('mikrotik');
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

  // Nama Merk tiap profil (untuk judul tab dan label field): satu query `ids`, dipanggil sebelum return dini.
  const profileIds = (values?.settings.profiles ?? [])
    .map((profile) => profile.brandId)
    .slice(0, NAME_IDS_MAX);
  const names = useQuery({
    ...brandOptionsQueryOptions({ ids: profileIds }),
    enabled: profileIds.length > 0,
  });
  const nameOf = (brandId: string) =>
    names.data?.items.find((option) => option.id === brandId)?.name ??
    (names.isError ? 'Merk' : 'Memuat…');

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
  const patchProfile = (brandId: string, change: (profile: ClProfile) => ClProfile) =>
    patch((draft) => ({
      ...draft,
      profiles: draft.profiles.map((profile) =>
        profile.brandId === brandId ? change(profile) : profile,
      ),
    }));
  const patchMode = (brandId: string, key: 'single' | 'multi', change: Partial<ClMode>) =>
    patchProfile(brandId, (profile) => ({
      ...profile,
      modes: { ...profile.modes, [key]: { ...profile.modes[key], ...change } },
    }));
  const takenBrandIds = new Set(settings.profiles.map((profile) => profile.brandId));
  const addProfile = () => {
    if (newBrand === null || takenBrandIds.has(newBrand)) return;
    patch((draft) => ({
      ...draft,
      profiles: [...draft.profiles, defaultProfile(newBrand, newDriver)],
    }));
    setTab(`profile:${newBrand}`);
    setNewBrand(null);
  };
  const removeProfile = (brandId: string) => {
    patch((draft) => ({
      ...draft,
      profiles: draft.profiles.filter((profile) => profile.brandId !== brandId),
    }));
    setTab('profiles');
  };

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
          else setError(describeError(failure));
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

  const modeFields = (profile: ClProfile, key: 'single' | 'multi') => {
    const mode = profile.modes[key];
    const brandId = profile.brandId;
    const suffix = `mode ${key} ${nameOf(brandId)}`;
    return (
      <FormSection title={key === 'single' ? 'Mode single' : 'Mode multi'}>
        {key === 'single' ? (
          <TextField
            id={`cl-${brandId}-${key}-ip`}
            label={`IP target ${suffix}`}
            value={mode.ip}
            placeholder="Kosong = diisi saat inject"
            onChange={(value) => patchMode(brandId, key, { ip: value })}
          />
        ) : null}
        <TextField
          id={`cl-${brandId}-${key}-server`}
          label={`IP server ${suffix}`}
          value={mode.ipServer}
          onChange={(value) => patchMode(brandId, key, { ipServer: value })}
        />
        <Select
          id={`cl-${brandId}-${key}-via`}
          label={`Koneksi ${suffix}`}
          options={CONNECT_OPTIONS}
          value={mode.connectVia}
          onValueChange={(value) =>
            patchMode(brandId, key, { connectVia: value as ClMode['connectVia'] })
          }
        />
        <TextField
          id={`cl-${brandId}-${key}-bridge`}
          label={`Bridge ${suffix}`}
          value={mode.interfaceBridge}
          onChange={(value) => patchMode(brandId, key, { interfaceBridge: value })}
        />
      </FormSection>
    );
  };

  const profileTab = (profile: ClProfile) => {
    const brandId = profile.brandId;
    const name = nameOf(brandId);
    return (
      <div className="space-y-6">
        <FormSection title="Kredensial bawaan perangkat">
          <Select
            id={`cl-${brandId}-driver`}
            label={`Driver inject ${name}`}
            options={DRIVER_OPTIONS}
            value={profile.driver}
            onValueChange={(value) =>
              patchProfile(brandId, (current) => ({ ...current, driver: value as ClDriver }))
            }
          />
          <TextField
            id={`cl-${brandId}-web`}
            label={`Templat tautan web ${name}`}
            value={profile.web}
            placeholder="https://{ip}/"
            onChange={(value) => patchProfile(brandId, (current) => ({ ...current, web: value }))}
          />
          <TextField
            id={`cl-${brandId}-username`}
            label={`Username bawaan ${name}`}
            value={profile.username}
            onChange={(value) =>
              patchProfile(brandId, (current) => ({ ...current, username: value }))
            }
          />
          <TextField
            id={`cl-${brandId}-password`}
            label={`Sandi bawaan ${name}`}
            value={profile.password}
            onChange={(value) =>
              patchProfile(brandId, (current) => ({ ...current, password: value }))
            }
          />
        </FormSection>
        {modeFields(profile, 'single')}
        {modeFields(profile, 'multi')}
      </div>
    );
  };

  const profilesTab = (
    <div className="space-y-6">
      <FormSection title="Profil Merk">
        {settings.profiles.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Belum ada profil. Tambah profil untuk Merk yang dipakai Country Lock.
          </p>
        ) : (
          <ul className="space-y-2">
            {settings.profiles.map((profile) => (
              <li
                key={profile.brandId}
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
              >
                <span className="text-sm">
                  {nameOf(profile.brandId)} ({profile.driver})
                </span>
                <Button
                  type="button"
                  variant="outline"
                  color="destructive"
                  size="sm"
                  aria-label={`Hapus profil ${nameOf(profile.brandId)}`}
                  onClick={() => removeProfile(profile.brandId)}
                >
                  Hapus
                </Button>
              </li>
            ))}
          </ul>
        )}
      </FormSection>
      <FormSection title="Tambah profil">
        <BrandField
          id="cl-new-profile-brand"
          label="Merk profil baru"
          value={newBrand}
          onChange={setNewBrand}
          exclude={takenBrandIds}
        />
        <Select
          id="cl-new-profile-driver"
          label="Driver profil baru"
          options={DRIVER_OPTIONS}
          value={newDriver}
          onValueChange={(value) => setNewDriver(value as ClDriver)}
        />
        <div>
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={newBrand === null}
            onClick={addProfile}
          >
            Tambah profil
          </Button>
        </div>
      </FormSection>
    </div>
  );

  const routerTab = (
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
                Pengaturan masih skema lama. Router dan jaringan dipakai ulang; tambah profil per
                Merk di tab Profil Merk lalu Simpan untuk memakai skema baru. Isi di server belum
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
          <FormTabs
            value={tab}
            onValueChange={setTab}
            tabs={[
              { id: 'router', label: 'Router dan jaringan', content: routerTab },
              { id: 'profiles', label: 'Profil Merk', content: profilesTab },
              ...settings.profiles.map((profile) => ({
                id: `profile:${profile.brandId}`,
                label: nameOf(profile.brandId),
                content: profileTab(profile),
              })),
            ]}
          />
        </form>
      </FormPage>
      <AlertDialog open={stale} onOpenChange={(open) => !open && setStale(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pengaturan diubah orang lain</AlertDialogTitle>
            <AlertDialogDescription>
              Orang lain menyimpan pengaturan baru sejak Anda membuka form ini, jadi isian Anda
              belum disimpan. Isian tetap ada sampai Anda memuat ulang; muat ulang membuangnya dan
              menampilkan versi terbaru.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Tetap di sini</AlertDialogCancel>
            <AlertDialogAction color="destructive" onClick={() => void reload()}>
              Muat ulang (buang suntingan saya)
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
