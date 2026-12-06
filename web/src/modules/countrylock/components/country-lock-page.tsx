import type { DeviceWebTarget, QcBridge } from '@countrylock/bridge-contract';
import { bundleBlockerOf } from '@countrylock/bundle-hold';
import { canInject } from '@countrylock/session-machine';
import { ClipboardList, Eye, KeyRound, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LinkField } from '@/components/link-field';
import { HeadroomBar, HeadroomFrame } from '@/components/page/headroom-bar';
import { Select } from '@/components/select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { isAuthenticated } from '@/modules/auth/session';
import { AUTO_INJECT_WARNING } from '../lib/auto-inject';
import { bundleErrorMessage } from '../lib/bundle-messages';
import { driversOf, firmwaresOf, profileChoices } from '../lib/bundle-profile';
import { tipeOptionsFor } from '../lib/type-firmware';
import { useCatalog } from '../use-catalog';
import { useCountryLock } from '../use-country-lock';
import { useDeviceWeb } from '../use-device-web';
import { useDraftRows } from '../use-draft-rows';
import { useInjectTarget } from '../use-inject-target';
import { useMulti } from '../use-multi';
import { useMultiBrand } from '../use-multi-brand';
import { useNetwork } from '../use-network';
import { useRouter } from '../use-router';
import { useViewerFold } from '../use-viewer-fold';
import { BundleEmptyState } from './bundle-empty-state';
import { BundleSyncDialog } from './bundle-sync-dialog';
import { CatalogSyncButton } from './catalog-sync-button';
import { ConnectionCard } from './connection-card';
import { CredentialDialog } from './credential-dialog';
import { DeviceWebPanel } from './device-web-panel';
import { DraftSummary } from './draft-summary';
import { InjectProgressDialog } from './inject-progress-dialog';
import { InjectResultCard } from './inject-result-card';
import { MultiPanel } from './multi-panel';
import { RecordDialog } from './record-dialog';
import { UpdateAppButton } from './update-app-button';
import { MonitoringList, WorkbenchLayout } from './workbench-layout';

export { AUTO_INJECT_WARNING };

function InfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm break-all">{value === '' ? '-' : value}</dd>
    </div>
  );
}

function StatusBadge({ label, up }: { label: string; up: boolean }) {
  return (
    <Badge color={up ? 'success' : 'destructive'} variant="soft">
      {label}: {up ? 'terhubung' : 'tidak terjangkau'}
    </Badge>
  );
}

/** Halaman Country Lock mode tunggal; hanya dirender bila jembatan desktop tersedia. */
export function CountryLockPage({
  bridge,
  canRecord = false,
  signedIn = isAuthenticated(),
}: {
  bridge: QcBridge;
  /**
   * Boleh mencatat Serial Number di halaman ini: data pengguna termuat (di dalam AppShell) dan izin `serial: edit`.
   * Tanpa itu draft hanya tampil sebagai ringkasan hanya-baca.
   */
  canRecord?: boolean;
  /** Sudah masuk; hanya menentukan alasan ringkasan draft. Bawaan membaca sesi aplikasi; parameter agar tes tak bergantung sesi global. */
  signedIn?: boolean;
}) {
  const draft = useDraftRows(bridge);
  // Jaringan komputer hidup di proses utama (jembatan v14); status dibaca di sini agar gerbang inject, Auto Inject, dan
  // tombol Mulai Multi memakai satu sumber (`held`).
  const network = useNetwork(bridge);
  const networkHold = network.status?.held ?? null;
  // Router jump (jembatan v15, hanya-baca): kartu informasi, tidak menahan inject.
  const router = useRouter(bridge);
  const {
    state,
    bundle,
    bundleStatus,
    brandId,
    profile,
    info,
    tipe,
    log,
    loading,
    progress,
    lastResult,
    credentialPrompt,
    injectBlocker,
    actions,
  } = useCountryLock(bridge, draft, network.status);
  const [confirmAuto, setConfirmAuto] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  // Multi hidup di proses utama (jembatan v9); `useMulti` tetap terpasang di semua mode agar peristiwa inject yang belum
  // dicatat selalu sampai ke draft, juga setelah batch dihentikan.
  const multi = useMulti(bridge, draft);
  const multiRunning = multi.snapshot?.running === true;
  // Penampil web perangkat (jembatan v16): sasaran hanya merk atau MAC; URL dan IP ditentukan proses utama.
  const deviceWeb = useDeviceWeb(bridge);
  const [viewTarget, setViewTarget] = useState<DeviceWebTarget | null>(null);
  const viewerFold = useViewerFold();
  const multiAvailable =
    multi.supported && bundle !== null && driversOf(bundle).includes('ubiquiti');
  const activeMode = multiAvailable ? mode : 'single';
  // Mode berganti: penampil perangkat mode lama ditutup (proses utama juga menutupnya saat Multi mulai/berhenti).
  const previousMode = useRef(activeMode);
  const { close: closeViewer } = deviceWeb;
  useEffect(() => {
    if (previousMode.current === activeMode) return;
    previousMode.current = activeMode;
    setViewTarget(null);
    closeViewer();
  }, [activeMode, closeViewer]);
  // Jendela dimuat ulang di tengah batch: kembali ke tampilan Multi.
  useEffect(() => {
    if (multiRunning) setMode('multi');
  }, [multiRunning]);
  // Katalog offline dibaca sekali dan dipakai dropdown Tipe, BU, dan Lokasi di form.
  const catalog = useCatalog(bridge);
  const multiBrand = useMultiBrand(
    bundle,
    catalog.snapshot?.catalog ?? null,
    activeMode === 'multi',
  );
  const target = useInjectTarget(catalog.snapshot?.catalog ?? null, tipe?.id ?? null);
  // Tipe hanya ada bila katalog aktif di build ini; tanpa itu Merk dan Firmware dipilih manual seperti biasa.
  const showTipe = catalog.supported && catalog.status?.state !== 'disabled';
  // BU/Lokasi ikut katalog offline.
  const showTarget = showTipe;
  // Semua field yang berlaku wajib terisi sebelum inject, termasuk Auto Inject (keputusan pemilik 2026-11-18).
  const missing = [
    brandId === null ? 'Merk' : null,
    showTipe && tipe === null ? 'Tipe' : null,
    !state.firmwareCode ? 'Firmware' : null,
    showTarget && target.buId === '' ? 'Business Unit' : null,
    showTarget && target.locationId === '' ? 'Lokasi' : null,
  ].filter((name): name is string => name !== null);
  const formComplete = missing.length === 0;
  const { setForm } = actions;
  const { pendingTarget } = target;
  // BU/lokasi terpilih dicatat di baris draft saat inject sukses, dan kelengkapan form menjaga inject (lewat ref di hook).
  useEffect(
    () => setForm({ target: pendingTarget, complete: formComplete }),
    [setForm, pendingTarget, formComplete],
  );

  function chooseMode(next: 'single' | 'multi') {
    // Auto Inject mode tunggal tak boleh tetap menyala di balik tampilan Multi.
    if (next === 'multi' && state.autoInject) actions.toggleAuto(false);
    if (next === 'single') multiBrand.close();
    setMode(next);
  }

  function viewSingle() {
    if (brandId === null) return;
    const target: DeviceWebTarget = { kind: 'single', brandId };
    setViewTarget(target);
    // Penampil yang dilipat dibuka dulu: tanpa badan yang terlihat tak ada tempat untuk tampilannya.
    viewerFold.setOpen(true);
    void deviceWeb.open(target);
  }

  function viewMulti(mac: string) {
    const target: DeviceWebTarget = { kind: 'multi', mac };
    setViewTarget(target);
    viewerFold.setOpen(true);
    void deviceWeb.open(target);
  }

  if (loading) {
    return <p className="p-4 text-sm text-muted-foreground">Memuat bundel Country Lock...</p>;
  }

  const deviceIp = profile?.modes.single.ip ?? '';
  const missingDeviceIp = profile !== null && deviceIp === '';
  const syncError = bundleStatus && bundle ? bundleErrorMessage(bundleStatus) : null;
  const catalogItems = catalog.snapshot?.catalog.items ?? [];
  // Pilihan Merk = Merk yang punya profil di bundel; Tipe dan Firmware mengikuti Merk terpilih.
  const brandChoices = profileChoices(bundle, catalogItems);
  const tipeItems = tipeOptionsFor(catalogItems, profile);
  const firmwareChoices = profile ? firmwaresOf(bundle, profile.driver, profile.brandId) : [];
  // Firmware dikunci hanya bila Tipe terpilih punya firmware yang ada di bundel (aplikasi lama).
  const firmwareLocked = tipe?.application.ok === true;
  const catalogReady = catalog.snapshot !== null;
  const activeMac = viewTarget?.kind === 'multi' ? viewTarget.mac : null;
  // Inject berjalan pada perangkat yang dilihat: tunggal = inject tunggal berjalan, Multi = baris itu sedang inject.
  const viewerBlocked =
    activeMode === 'single'
      ? state.injecting
      : activeMac !== null &&
        multi.snapshot?.devices.some(
          (device) => device.mac === activeMac && device.status === 'injecting',
        ) === true;
  const viewerPanel = deviceWeb.supported ? (
    <DeviceWebPanel
      device={deviceWeb}
      fold={viewerFold}
      blocked={viewerBlocked}
      activeMac={activeMac}
      onOpenInBrowser={(mac) => void multi.actions.openWeb(mac)}
      onRetry={() => viewTarget && void deviceWeb.open(viewTarget)}
    />
  ) : null;

  const connectionCard = <ConnectionCard network={network} router={router} />;

  // Kartu pilihan perangkat mode tunggal (kolom kontrol).
  const deviceCard = (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>Perangkat</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className={showTipe ? 'grid gap-4 sm:grid-cols-3' : 'grid gap-4 sm:grid-cols-2'}>
          <LinkField
            id="country-lock-brand"
            required
            label="Merk"
            placeholder={brandChoices.length === 0 ? 'Belum ada profil Merk' : 'Pilih merk'}
            value={brandId}
            options={brandChoices.map((choice) => ({
              id: choice.brandId,
              label: choice.name,
            }))}
            // Mengosongkan field tidak membuang pilihan: Merk hanya diganti, tak dilepas.
            onChange={(id) => {
              if (id !== null && id !== brandId) actions.select(id, null);
            }}
            localFilter
            disabled={state.injecting || brandChoices.length === 0}
          />
          {showTipe ? (
            <LinkField
              id="country-lock-tipe"
              required
              label="Tipe"
              placeholder={
                !profile
                  ? 'Pilih merk dulu'
                  : tipeItems.length === 0
                    ? 'Belum ada Tipe di katalog'
                    : 'Pilih tipe'
              }
              value={tipe?.id ?? null}
              options={tipeItems.map((item) => ({ id: item.id, label: item.model }))}
              onChange={(id) =>
                actions.selectTipe(tipeItems.find((item) => item.id === id) ?? null)
              }
              localFilter
              disabled={!profile || state.injecting || tipeItems.length === 0}
            />
          ) : null}
          <Select
            id="country-lock-firmware"
            required
            label="Firmware"
            placeholder={profile ? 'Pilih firmware' : 'Pilih merk dulu'}
            value={state.firmwareCode ?? ''}
            options={firmwareChoices.map((firmware) => ({
              value: firmware.code,
              label: firmware.label || firmware.code,
            }))}
            onValueChange={(value) => brandId && actions.select(brandId, value)}
            disabled={!profile || state.injecting || firmwareLocked}
          />
        </div>
        {showTarget ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <LinkField
              id="country-lock-bu"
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
              disabled={state.injecting || target.buOptions.length === 0}
            />
            <LinkField
              id="country-lock-location"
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
              disabled={state.injecting || target.locationOptions.length === 0}
            />
          </div>
        ) : null}
        {tipe && !tipe.application.ok ? (
          <p className="text-sm text-warning-text">{tipe.application.message}</p>
        ) : null}

        {missingDeviceIp ? (
          <p className="text-sm text-destructive-text">
            IP perangkat mode tunggal belum diatur di bundel untuk merk ini.
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <StatusBadge label="Perangkat" up={state.devicePingable} />
          {/* Dengan jembatan v15, keadaan router ada di kartu Koneksi (REST); chip ping hanya untuk jembatan lama,
                      supaya satu layar tidak memuat dua status router yang saling bertentangan. */}
          {router.supported ? null : <StatusBadge label="Router jump" up={state.routerPingable} />}
        </div>

        {/* Perangkat yang sedang terbaca: operator harus melihat serial yang akan di-inject. Salinan saat inject dimulai
            ada di kartu Hasil inject. */}
        <section aria-label="Perangkat terbaca">
          <dl className="grid grid-cols-2 gap-3 rounded-md border p-3 sm:grid-cols-4">
            <InfoItem label="Model" value={info?.model ?? ''} />
            <InfoItem label="Serial" value={state.serial} />
            <InfoItem label="Negara" value={info?.country ?? ''} />
            <InfoItem label="Alamat" value={deviceIp} />
          </dl>
        </section>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Checkbox
              id="country-lock-auto"
              checked={state.autoInject}
              onCheckedChange={(checked) => {
                // Konfirmasi hanya saat dinyalakan; mematikan tanpa konfirmasi.
                if (checked === true) setConfirmAuto(true);
                else actions.toggleAuto(false);
              }}
            />
            <Label htmlFor="country-lock-auto">Auto Inject</Label>
          </div>
          <Button
            type="button"
            onClick={actions.inject}
            disabled={!canInject(state) || !formComplete || injectBlocker !== null}
          >
            Inject
          </Button>
          <Button
            type="button"
            variant="outline"
            color="primary"
            onClick={actions.openCredentials}
            disabled={!profile}
          >
            <KeyRound />
            Kredensial
          </Button>
          {deviceWeb.supported ? (
            <Button
              type="button"
              variant="outline"
              color="primary"
              onClick={viewSingle}
              disabled={brandId === null || missingDeviceIp || state.injecting}
            >
              <Eye />
              Lihat perangkat
            </Button>
          ) : null}
        </div>
        {injectBlocker !== null && draft.status !== 'loading' ? (
          <p role="status" className="text-sm text-warning-text">
            {injectBlocker}
          </p>
        ) : null}
        {!formComplete ? (
          <p className="text-sm text-muted-foreground">
            Wajib diisi sebelum inject: {missing.join(', ')}.
            {showTipe && !catalogReady
              ? ' Katalog belum tersinkron: tekan tombol sinkron di kanan atas halaman ini.'
              : ''}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );

  // Ringkasan draft (kolom pemantauan), sama di kedua mode.
  const draftSummary =
    draft.status === 'loading' ? (
      <p className="text-sm text-muted-foreground">Memuat draft...</p>
    ) : draft.status === 'error' ? null : (
      <DraftSummary
        rows={draft.rows}
        note={
          canRecord
            ? 'Belum diunggah ke Daftar Serial Number. Hasil inject disimpan di komputer ini.'
            : `${
                signedIn
                  ? 'Akun ini tidak punya izin mencatat Serial Number'
                  : 'Masuk dulu untuk mencatat ke Daftar Serial Number'
              }. Hasil inject disimpan di komputer ini.`
        }
        action={
          canRecord ? (
            <Button type="button" onClick={() => setRecordOpen(true)}>
              <ClipboardList />
              Catat Serial Number
            </Button>
          ) : null
        }
      />
    );

  return (
    // Kerangka seragam (kit): lebar dan padding datang dari PageContainer (AppShell) atau pembungkus ringan rute.
    <HeadroomFrame className="w-full gap-4">
      <HeadroomBar className="pt-1 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold">Country Lock</h1>
            {bundle ? (
              <span className="text-xs text-muted-foreground">Bundel nomor {bundle.number}</span>
            ) : null}
            {/* Tombol manual (memaksa sinkron); tanpa bundel tombolnya ada di keadaan kosong. */}
            {bundle && bundleStatus?.state !== 'disabled' ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                color="primary"
                className="self-center"
                disabled={bundleStatus?.state === 'syncing'}
                onClick={actions.syncBundle}
              >
                <RefreshCw
                  className={bundleStatus?.state === 'syncing' ? 'animate-spin' : undefined}
                />
                {bundleStatus?.state === 'syncing' ? 'Menyinkronkan...' : 'Sinkronkan sekarang'}
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {/* Sinkron data offline hanya relevan di halaman ini (keputusan pemilik 2026-11-18). */}
            <CatalogSyncButton bridge={bridge} />
            {bundle && multiAvailable ? (
              <fieldset className="m-0 flex min-w-0 items-center gap-1 border-0 p-0">
                <legend className="sr-only">Mode</legend>
                <Button
                  type="button"
                  size="sm"
                  variant={activeMode === 'single' ? 'solid' : 'outline'}
                  color="primary"
                  aria-pressed={activeMode === 'single'}
                  disabled={multiRunning}
                  onClick={() => chooseMode('single')}
                >
                  Tunggal
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={activeMode === 'multi' ? 'solid' : 'outline'}
                  color="primary"
                  aria-pressed={activeMode === 'multi'}
                  disabled={state.injecting}
                  onClick={() => chooseMode('multi')}
                >
                  Multi-Device
                </Button>
                {multiRunning ? (
                  <span className="text-xs text-muted-foreground">Hentikan Multi dulu</span>
                ) : null}
              </fieldset>
            ) : null}
          </div>
        </div>
      </HeadroomBar>

      {!bundle ? (
        <BundleEmptyState bridge={bridge} status={bundleStatus} onSync={actions.syncBundle} />
      ) : (
        <>
          {syncError ? (
            <Alert color="warning" icon={false}>
              <TriangleAlert />
              <AlertTitle>Sinkron bundel belum berhasil</AlertTitle>
              <AlertDescription>
                {syncError} Bundel nomor {bundle.number} tetap dipakai.
              </AlertDescription>
              {bundleStatus?.error === 'APP_TOO_OLD' && bridge.app ? (
                <div className="col-start-2 pt-2">
                  <UpdateAppButton bridge={bridge} size="sm" />
                </div>
              ) : null}
            </Alert>
          ) : null}

          {/* Ruang kerja dua kolom: kontrol di kiri, pemantauan di kanan (satu kolom di layar sempit). */}
          {activeMode === 'multi' ? (
            <MultiPanel
              bundle={bundle}
              catalog={catalog.snapshot?.catalog ?? null}
              multi={multi}
              merk={multiBrand}
              injectBlocker={
                // Draft masih dimuat: alasan draft belum berarti, tetapi kunci unduhan dan jaringan tetap harus
                // terlihat (Mulai ikut nonaktif karenanya).
                draft.status === 'loading'
                  ? (bundleBlockerOf(bundleStatus) ?? networkHold)
                  : injectBlocker
              }
              startHeld={bundleBlockerOf(bundleStatus) !== null || networkHold !== null}
              onViewDevice={deviceWeb.supported ? viewMulti : undefined}
            >
              {(parts) => (
                <WorkbenchLayout
                  controls={
                    <>
                      {connectionCard}
                      {parts.controls}
                    </>
                  }
                  monitoring={
                    <>
                      {viewerPanel}
                      <MonitoringList>
                        {parts.monitoring}
                        {draftSummary}
                      </MonitoringList>
                    </>
                  }
                />
              )}
            </MultiPanel>
          ) : (
            <WorkbenchLayout
              controls={
                <>
                  {connectionCard}
                  {deviceCard}
                </>
              }
              monitoring={
                <>
                  {viewerPanel}
                  <MonitoringList>
                    <InjectResultCard
                      result={lastResult}
                      info={null}
                      onView={deviceWeb.supported ? viewSingle : undefined}
                      viewDisabled={brandId === null || missingDeviceIp || state.injecting}
                    />
                    {draftSummary}
                  </MonitoringList>
                </>
              }
            />
          )}
        </>
      )}

      <BundleSyncDialog status={bundleStatus} network={network.status} />

      <AlertDialog open={confirmAuto} onOpenChange={setConfirmAuto}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Nyalakan Auto Inject?</AlertDialogTitle>
            <AlertDialogDescription>{AUTO_INJECT_WARNING}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => actions.toggleAuto(true)}>Lanjut</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {canRecord && draft.status === 'ready' ? (
        <RecordDialog
          open={recordOpen}
          onOpenChange={setRecordOpen}
          draft={{ rows: draft.rows, replace: draft.replace, saveFailed: draft.saveFailed }}
        />
      ) : null}

      <CredentialDialog
        prompt={credentialPrompt}
        onSubmit={actions.submitCredentials}
        onCancel={actions.dismissCredentials}
      />
      <InjectProgressDialog
        progress={progress}
        log={log}
        onCancel={actions.cancel}
        onClose={actions.closeProgress}
      />
    </HeadroomFrame>
  );
}
