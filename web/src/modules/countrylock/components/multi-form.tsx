import type { BundleDto } from '@countrylock/bridge-contract';
import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LinkField } from '@/components/link-field';
import { Select } from '@/components/select';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AUTO_INJECT_WARNING } from '../lib/auto-inject';
import { firmwaresOf } from '../lib/bundle-profile';
import {
  loadMultiPrefs,
  MULTI_CONCURRENCY_MAX,
  MULTI_CONCURRENCY_MIN,
  parseConcurrency,
  saveMultiPrefs,
} from '../lib/multi-prefs';
import { resolveTypeApplication } from '../lib/type-firmware';
import { useInjectTarget } from '../use-inject-target';
import type { UseMulti } from '../use-multi';
import { multiTipeOptions, type UseMultiBrand } from '../use-multi-brand';

/**
 * Form konfigurasi batch Multi: Merk (Ubiquiti, atau Mikrotik yang punya Tipe paralel; satu-satunya terpilih sendiri saat form pertama
 * dibuka, dan Merk yang hilang dari bundel dikosongkan, lihat `useMultiBrand`), Tipe, Firmware, Business Unit, dan
 * Lokasi dipilih sekali per batch (satu Tipe per batch, keputusan pemilik 2026-11-19) dan terkunci selama Multi berjalan; Concurrent boleh diubah kapan saja. IP komputer yang
 * dikecualikan dari pemindaian diisi proses utama dari bundel. Semua field wajib terisi sebelum Mulai (keputusan pemilik 2026-11-18).
 */
export function MultiForm({
  bundle,
  catalog,
  multi,
  merk,
  startHeld,
  actionSlot,
}: {
  bundle: BundleDto;
  catalog: DesktopCatalogDto | null;
  multi: UseMulti;
  merk: UseMultiBrand;
  /** Footer panel kontrol: Auto Inject, Mulai/Hentikan, dan petunjuk isian dirender di sana. */
  actionSlot: HTMLElement | null;
  /** Bundel sedang diunduh, jaringan komputer, atau mode router belum sesuai: batch baru tak dapat dimulai (Hentikan tetap bisa). */
  startHeld: boolean;
}) {
  const running = multi.snapshot?.running === true;
  const { actions } = multi;

  const [tipeId, setTipeId] = useState<string | null>(null);
  const [manualFirmware, setManualFirmware] = useState('');
  const [prefs] = useState(loadMultiPrefs);
  const [concurrencyText, setConcurrencyText] = useState(String(prefs.concurrency));
  const [localAuto, setLocalAuto] = useState(false);
  const [confirmAuto, setConfirmAuto] = useState(false);

  const { choices: brandChoices, brand } = merk;
  const brandId = brand?.brandId ?? null;
  // Ganti atau kosongnya Merk (oleh operator atau karena bundel baru) mengosongkan Tipe dan Firmware milik Merk lama.
  const [shownBrandId, setShownBrandId] = useState(brandId);
  if (shownBrandId !== brandId) {
    setShownBrandId(brandId);
    setTipeId(null);
    setManualFirmware('');
  }
  const items = useMemo(() => multiTipeOptions(catalog?.items ?? [], brand), [catalog, brand]);
  const tipe = items.find((item) => item.id === tipeId) ?? null;
  const application = tipe ? resolveTypeApplication(tipe, bundle, brandId) : null;
  const firmwareOptions = brand === null ? [] : firmwaresOf(bundle, brand.driver, brandId);
  const firmwareLocked = application?.ok === true;
  // Pilihan manual yang tak lagi ada (bundel berganti) dianggap belum dipilih.
  const manualAvailable = firmwareOptions.some((firmware) => firmware.code === manualFirmware);
  const firmwareCode = application?.ok
    ? application.firmwareCode
    : manualAvailable
      ? manualFirmware
      : '';
  const target = useInjectTarget(catalog, tipeId);

  // Tampilan dipasang ulang di tengah batch (muat ulang UI, panel dibangun lagi): isian dipulihkan dari proses utama.
  const batch = running ? multi.snapshot?.batch : undefined;
  const batchKey = batch ? JSON.stringify(batch) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: dipulihkan hanya saat isi batch atau Merk berubah.
  useEffect(() => {
    if (!batch || (batch.brandId !== undefined && batch.brandId !== brandId)) return;
    setTipeId(batch.itemId);
    setManualFirmware(batch.firmwareCode);
    target.setBu(batch.buId);
    target.setLocation(batch.locationId);
  }, [batchKey, brandId]);

  // Dimatikan mesin (mis. akun berganti): pilihan lokal ikut mati agar Mulai berikutnya tak menyalakannya lagi.
  const engineOff = running && multi.snapshot?.autoInject === false;
  useEffect(() => {
    if (engineOff) setLocalAuto(false);
  }, [engineOff]);

  const concurrency = parseConcurrency(concurrencyText);
  const autoInject = running ? multi.snapshot?.autoInject === true : localAuto;

  // Ingat nilai sah terakhir (nilai tak sah tidak menimpa ingatan).
  const lastPrefs = useRef(prefs);
  useEffect(() => {
    const next = {
      concurrency: concurrency ?? lastPrefs.current.concurrency,
    };
    lastPrefs.current = next;
    saveMultiPrefs(next);
  }, [concurrency]);

  // Muat ulang jendela di tengah batch: tampilkan Concurrent yang sebenarnya dipakai mesin (sekali, agar ketikan tak ditimpa).
  const syncedRef = useRef(false);
  const liveConcurrency = multi.snapshot?.running === true ? multi.snapshot.concurrency : null;
  useEffect(() => {
    if (liveConcurrency === null || syncedRef.current) return;
    syncedRef.current = true;
    setConcurrencyText(String(liveConcurrency));
  }, [liveConcurrency]);

  const missing = [
    brandId === null ? 'Merk' : null,
    tipe === null ? 'Tipe' : null,
    firmwareCode === '' ? 'Firmware' : null,
    target.buId === '' ? 'Business Unit' : null,
    target.locationId === '' ? 'Lokasi' : null,
  ].filter((name): name is string => name !== null);
  const catalogReady = catalog !== null;
  // Saat berjalan, keputusan proses utama yang ditampilkan; sebelum mulai, centang Tipe di katalog.
  const oneByOne = running
    ? multi.snapshot?.parallel === false
    : tipe !== null && tipe.parallelInject !== true;
  const canStart = !startHeld && missing.length === 0 && concurrency !== null;

  function start() {
    if (!canStart || concurrency === null || tipe === null || brandId === null) return;
    const bu = target.pendingTarget;
    void multi.start({
      // Merk profil ikut dikirim agar proses utama memakai profil yang sama (satu driver dapat dipakai beberapa Merk).
      brandId,
      firmwareCode,
      concurrency,
      autoInject: localAuto,
      target: {
        itemId: tipe.id,
        itemLabel: tipe.model,
        buId: bu.buId ?? '',
        buLabel: bu.buLabel ?? '',
        locationId: bu.locationId ?? '',
        locationLabel: bu.locationLabel ?? '',
      },
    });
  }

  function changeConcurrency(text: string) {
    setConcurrencyText(text);
    const n = parseConcurrency(text);
    if (running && n !== null) actions.setConcurrency(n);
  }

  function changeAuto(on: boolean) {
    setLocalAuto(on);
    if (running) actions.setAutoInject(on);
  }

  return (
    <div className="space-y-4">
      {/* Merk sendiri dulu, baru Tipe+Firmware berpasangan (sama dengan `single-device-form.tsx`): panel kontrol
          selebar 300-480px, jadi breakpoint `sm:` (berbasis lebar VIEWPORT, bukan lebar panel) selalu aktif dan
          memaksa 3 kolom berdesakan di sini — diperbaiki 2026-12-10 (laporan uji perangkat nyata). */}
      <LinkField
        id="multi-brand"
        required
        label="Merk"
        placeholder={brandChoices.length === 0 ? 'Belum ada profil Merk' : 'Pilih merk'}
        value={brandId}
        options={brandChoices.map((choice) => ({ id: choice.brandId, label: choice.name }))}
        onChange={(id) => {
          if (id !== null) merk.pick(id);
        }}
        localFilter
        disabled={running || brandChoices.length === 0}
      />
      <div className="grid grid-cols-2 gap-4">
        <LinkField
          id="multi-tipe"
          required
          label="Tipe"
          placeholder={
            !catalogReady
              ? 'Belum tersinkron'
              : brandId === null
                ? 'Pilih merk dulu'
                : items.length === 0
                  ? 'Belum ada Tipe Merk ini di katalog'
                  : 'Pilih tipe'
          }
          value={tipeId}
          options={items.map((item) => ({ id: item.id, label: item.model }))}
          onChange={(id) => {
            setTipeId(id);
            setManualFirmware('');
          }}
          localFilter
          disabled={running || items.length === 0}
        />
        <Select
          id="multi-firmware"
          required
          label="Firmware"
          placeholder={brandId === null ? 'Pilih merk dulu' : 'Pilih firmware'}
          value={firmwareCode}
          options={firmwareOptions.map((firmware) => ({
            value: firmware.code,
            label: firmware.label || firmware.code,
          }))}
          onValueChange={setManualFirmware}
          disabled={running || brandId === null || firmwareLocked}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <LinkField
          id="multi-bu"
          required
          label="Business Unit"
          placeholder={
            !catalogReady
              ? 'Belum tersinkron'
              : target.buOptions.length === 0
                ? 'Tidak ada BU'
                : 'Pilih BU'
          }
          options={target.buOptions}
          value={target.buId === '' ? null : target.buId}
          onChange={target.setBu}
          localFilter
          disabled={running || target.buOptions.length === 0}
        />
        <LinkField
          id="multi-location"
          required
          label="Lokasi"
          placeholder={
            !catalogReady
              ? 'Belum tersinkron'
              : target.locationOptions.length === 0
                ? 'Tidak ada lokasi'
                : 'Pilih lokasi'
          }
          options={target.locationOptions}
          value={target.locationId === '' ? null : target.locationId}
          onChange={target.setLocation}
          localFilter
          disabled={running || target.locationOptions.length === 0}
        />
      </div>
      {tipe && application && !application.ok ? (
        <p className="text-sm text-warning-text">{application.message}</p>
      ) : null}
      {oneByOne ? (
        <p role="status" className="text-sm text-warning-text">
          Tipe ini belum dicentang "Boleh inject paralel" di Data Tipe, jadi perangkat diproses satu
          per satu.
        </p>
      ) : null}

      {actionSlot === null
        ? null
        : createPortal(
            <div className="space-y-2">
              <div className="space-y-1.5">
                <Label htmlFor="multi-concurrency">Concurrent</Label>
                <Input
                  id="multi-concurrency"
                  type="number"
                  inputMode="numeric"
                  min={MULTI_CONCURRENCY_MIN}
                  max={MULTI_CONCURRENCY_MAX}
                  value={concurrencyText}
                  aria-invalid={concurrency === null}
                  onChange={(event) => changeConcurrency(event.target.value)}
                />
                {concurrency === null ? (
                  <p className="text-xs text-destructive-text">
                    Concurrent harus {MULTI_CONCURRENCY_MIN} sampai {MULTI_CONCURRENCY_MAX}.
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="multi-auto"
                    checked={autoInject}
                    onCheckedChange={(checked) => {
                      // Konfirmasi hanya saat dinyalakan; mematikan tanpa konfirmasi (sama dengan mode tunggal).
                      if (checked === true) setConfirmAuto(true);
                      else changeAuto(false);
                    }}
                  />
                  <Label htmlFor="multi-auto">Auto Inject</Label>
                </div>
                {running ? (
                  <Button
                    type="button"
                    variant="soft"
                    color="destructive"
                    onClick={() => void multi.stop()}
                  >
                    Hentikan
                  </Button>
                ) : (
                  <Button type="button" onClick={start} disabled={!canStart}>
                    Mulai
                  </Button>
                )}
              </div>
              {!running && missing.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  Wajib diisi sebelum Multi dimulai: {missing.join(', ')}.
                  {!catalogReady
                    ? ' Katalog belum tersinkron: tekan tombol sinkron di kanan atas halaman ini.'
                    : ''}
                </p>
              ) : null}
              {running && tipe === null ? (
                <p className="text-sm text-muted-foreground">
                  Batch sedang berjalan (dimulai sebelum jendela ini dimuat ulang); Merk, Tipe, BU,
                  dan Lokasinya dipegang proses utama.
                </p>
              ) : null}
            </div>,
            actionSlot,
          )}

      <AlertDialog open={confirmAuto} onOpenChange={setConfirmAuto}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Nyalakan Auto Inject?</AlertDialogTitle>
            <AlertDialogDescription>{AUTO_INJECT_WARNING}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => changeAuto(true)}>Lanjut</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
