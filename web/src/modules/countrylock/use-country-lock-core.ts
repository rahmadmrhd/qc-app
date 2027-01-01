// Pemilik tunggal keadaan Country Lock yang harus tetap hidup di halaman lain (keputusan pemilik 2026-12-30): draft,
// inject Tunggal, Multi, dan dependensinya. Dipakai HANYA oleh runtime di root; halaman membacanya dari store.
import type { QcBridge, RouterModeStatus } from '@countrylock/bridge-contract';
import type { MultiDeviceDto } from '@countrylock/multi/snapshot';
import { useCallback, useEffect, useRef, useState } from 'react';
import { beginBusy } from '@/app/pwa/busy';
import { useDraftProofUploads } from '@/modules/serial/lib/use-draft-proof-uploads';
import { firmwaresOf, profileChoices, profileOf } from './lib/bundle-profile';
import { resolveTypeApplication } from './lib/type-firmware';
import { useOcrPrefs } from './ocr/ocr-prefs';
import { followHeld, useBrandSwitch } from './use-brand-switch';
import { useCatalog } from './use-catalog';
import { routerSyncBlockerOf, useCountryLock } from './use-country-lock';
import { useDismissMultiToast, useMultiToasts } from './use-country-lock-toasts';
import { supportsOcrScan } from './use-credentials';
import { useDraftRows } from './use-draft-rows';
import { useDropDetachedUploads } from './use-drop-detached-uploads';
import { useInjectTarget } from './use-inject-target';
import { useMulti } from './use-multi';
import { useNetwork } from './use-network';
import { type SavedSelection, useRestoreSelection } from './use-restore-selection';
import { useRouter } from './use-router';
import { routerModeBlockerOf, supportsRouterMode, useRouterMode } from './use-router-mode';
import { useRowRecorder } from './use-row-recorder';

export function useCountryLockCore(bridge: QcBridge) {
  const draft = useDraftRows(bridge, useRowRecorder(bridge));
  // Antrean foto bukti milik draft (bukan milik tab, dialog, atau halaman): melepas tampilan tak membatalkan unggahan.
  const draftProof = useDraftProofUploads(draft.replace);
  useDropDetachedUploads(draft.rows, draftProof.uploads);
  const network = useNetwork(bridge);
  const router = useRouter(bridge);
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  const [routerModeStatus, setRouterModeStatus] = useState<RouterModeStatus | null>(null);
  const routerModeBlocker = routerModeBlockerOf(routerModeStatus);
  // Status batch belum terbaca (baru dimuat ulang): perangkat Tunggal jangan disentuh dulu.
  const [multiUnknown, setMultiUnknown] = useState(true);
  const [ocrPrefs] = useOcrPrefs();
  const ocrEnabled = supportsOcrScan(bridge) && ocrPrefs.enabled;
  const lock = useCountryLock(
    bridge,
    draft,
    network.status,
    router.status,
    mode,
    routerModeBlocker,
    multiUnknown,
    ocrEnabled,
  );
  const { state, bundle, brandId, profile, tipe, routerRotation, heldCount, actions } = lock;
  const catalog = useCatalog(bridge);
  const catalogItemsRef = useRef(catalog.snapshot?.catalog.items);
  catalogItemsRef.current = catalog.snapshot?.catalog.items;
  // `routerSyncBlockerOf` = satu-satunya sumber pesan G4, sama dengan yang dipakai mode Tunggal.
  const multi = useMulti(
    bridge,
    draft,
    routerSyncBlockerOf(router.status) ?? routerModeBlocker,
    useCallback((itemId: string) => {
      const item = catalogItemsRef.current?.find((entry) => entry.id === itemId);
      return item ? (item.serialCount === 2 ? 2 : 1) : undefined;
    }, []),
  );
  const multiRunning = multi.snapshot?.running === true;
  const multiKnown = !multi.supported || multi.snapshot !== null || multi.settled;
  // Lewat efek agar berubah bersama `mode` saat batch ternyata berjalan.
  useEffect(() => {
    if (multiKnown) setMultiUnknown(false);
  }, [multiKnown]);
  useMultiToasts(multi.snapshot);
  useDismissMultiToast();
  // Perangkat Multi yang sudah hilang dari mesin (batch berhenti) tetap dapat dilihat datanya; `at` = terakhir terhubung.
  const multiSeen = useRef(new Map<string, { device: MultiDeviceDto; at: number }>());
  for (const item of multi.snapshot?.devices ?? []) {
    const seen = multiSeen.current.get(item.mac);
    if (seen?.device === item) continue;
    const connected = item.status !== 'disconnected';
    multiSeen.current.set(item.mac, {
      device: item,
      at: connected || !seen ? Date.now() : seen.at,
    });
  }
  const catalogItems = catalog.snapshot?.catalog.items;
  // Centang dibaca dari katalog terkini, bukan salinan Tipe saat dipilih: sinkron dapat mengubahnya.
  const tipeItem = tipe ? catalogItems?.find((item) => item.id === tipe.id) : undefined;
  const multiAvailable =
    multi.supported &&
    tipeItem?.parallelInject === true &&
    (profile?.driver === 'ubiquiti' || supportsRouterMode(bridge));
  // Batch yang berjalan selalu tampil sebagai Multi, apa pun Tipe di form, agar Hentikan tidak hilang.
  const activeMode: 'single' | 'multi' =
    multiRunning || (mode === 'multi' && multiAvailable) ? 'multi' : 'single';
  const modeLocked = multiRunning || state.injecting;
  // Batch hidup di proses utama: sesudah tampilan dimuat ulang pilihan mode ikut kembali ke Multi.
  useEffect(() => {
    if (multiRunning) setMode('multi');
  }, [multiRunning]);
  // Tipe tak lagi boleh paralel: sungguh kembali ke Tunggal, jadi memilih Tipe paralel lagi tidak menghidupkan Multi.
  useEffect(() => {
    if (!multiRunning && mode === 'multi' && !multiAvailable) setMode('single');
  }, [multiRunning, mode, multiAvailable]);
  // Auto Inject Tunggal tak pernah hidup tersembunyi selagi Multi, jadi juga mati saat kembali ke Tunggal.
  useEffect(() => {
    if (activeMode === 'multi' && state.autoInject) actions.toggleAuto(false);
  }, [activeMode, state.autoInject, actions]);
  const routerMode = useRouterMode({
    bridge,
    brandId,
    mode: activeMode,
    bundleNumber: bundle?.number ?? null,
    ready: router.status?.verdict.kind === 'ok' && !router.status.busy,
    switching: routerRotation.switching,
    refreshKey: `${routerRotation.status?.activePort ?? ''}|${heldCount}|${multi.error ?? ''}`,
    setStatus: setRouterModeStatus,
    onApplied: routerRotation.reload,
  });
  const target = useInjectTarget(catalog.snapshot?.catalog ?? null, tipe?.id ?? null);
  const showTipe = catalog.supported && catalog.status?.state !== 'disabled';
  const showTarget = showTipe;
  /** Mengisi form dari isian tersimpan atau dari batch yang berjalan. */
  const applySelection = (saved: SavedSelection) => {
    actions.select(saved.brandId, saved.firmwareCode);
    const item = catalogItems?.find((entry) => entry.id === saved.tipeId);
    if (!item) return;
    actions.selectTipe(item);
    // Tipe tanpa firmware sendiri mengosongkan Firmware: kembalikan pilihan manualnya bila masih ada di bundel.
    const brand = profileOf(bundle, saved.brandId);
    const manual =
      brand !== null &&
      !resolveTypeApplication(item, bundle, saved.brandId).ok &&
      firmwaresOf(bundle, brand.driver, saved.brandId).some((f) => f.code === saved.firmwareCode);
    if (manual) actions.select(saved.brandId, saved.firmwareCode);
  };
  useRestoreSelection({
    ready: bundle !== null && (!showTipe || catalog.snapshot !== null),
    selection: { brandId, tipeId: tipe?.id ?? null, firmwareCode: state.firmwareCode },
    restore: applySelection,
  });
  // Isian batch yang berjalan dipulihkan sesudah tampilan dimuat ulang. Sesudah `useRestoreSelection` supaya menang;
  // Merk pulih begitu bundelnya ada, Tipe menyusul saat katalog termuat.
  const batch = multiRunning ? multi.snapshot?.batch : undefined;
  const batchKey = batch ? JSON.stringify(batch) : null;
  const batchItem = catalogItems?.find((item) => item.id === batch?.itemId);
  const batchBrandId = batch?.brandId ?? batchItem?.brandId;
  const batchBrandReady = profileOf(bundle, batchBrandId ?? null) !== null;
  const batchItemReady = batchItem !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya saat isi batch, Merk, atau Tipe-nya baru tersedia
  useEffect(() => {
    if (!batch || !batchBrandReady || batchBrandId === undefined) return;
    applySelection({
      brandId: batchBrandId,
      tipeId: batch.itemId,
      firmwareCode: batch.firmwareCode,
    });
    target.setBu(batch.buId);
    target.setLocation(batch.locationId);
  }, [batchKey, batchBrandReady, batchItemReady]);
  const formComplete =
    brandId !== null &&
    !!state.firmwareCode &&
    (!showTipe || tipe !== null) &&
    (!showTarget || (target.buId !== '' && target.locationId !== ''));
  const { setForm } = actions;
  const { pendingTarget } = target;
  // BU/lokasi terpilih dicatat di baris draft saat inject sukses, dan kelengkapan form menjaga inject (lewat ref di
  // hook): efek samping, bukan nilai turunan murni.
  useEffect(
    () => setForm({ target: pendingTarget, complete: formComplete }),
    [setForm, pendingTarget, formComplete],
  );
  const brandChoices = profileChoices(bundle, catalog.snapshot?.catalog.items ?? []);
  const brandSwitch = useBrandSwitch({
    bridge,
    rotation: routerRotation,
    brandId,
    choices: brandChoices,
    disabled: state.injecting || activeMode !== 'single',
    held: followHeld(network.status, router.status?.verdict.kind ?? null),
    select: (id) => actions.select(id, null),
  });
  // Tampilan baru menunggu batch Multi dan port yang masih harus menyusul.
  const holdReload = multiRunning || brandSwitch.following;
  useEffect(() => (holdReload ? beginBusy('reload') : undefined), [holdReload]);

  return {
    bridge,
    draft,
    draftProof,
    network,
    router,
    lock,
    setMode,
    routerModeStatus,
    routerModeBlocker,
    catalog,
    multi,
    multiRunning,
    multiSeen,
    multiAvailable,
    activeMode,
    modeLocked,
    routerMode,
    target,
    showTipe,
    showTarget,
    formComplete,
    brandChoices,
    brandSwitch,
  };
}

export type CountryLockCore = ReturnType<typeof useCountryLockCore>;
