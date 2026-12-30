// Pemilik tunggal keadaan Country Lock yang harus tetap hidup di halaman lain (keputusan pemilik 2026-12-30): draft,
// inject Tunggal, Multi, dan dependensinya. Dipakai HANYA oleh runtime di root; halaman membacanya dari store.
import type { QcBridge, RouterModeStatus } from '@countrylock/bridge-contract';
import type { MultiDeviceDto } from '@countrylock/multi/snapshot';
import { useCallback, useEffect, useRef, useState } from 'react';
import { beginBusy } from '@/app/pwa/busy';
import { useDraftProofUploads } from '@/modules/serial/lib/use-draft-proof-uploads';
import { firmwaresOf, profileChoices, profileOf } from './lib/bundle-profile';
import { resolveTypeApplication } from './lib/type-firmware';
import { followHeld, useBrandSwitch } from './use-brand-switch';
import { useCatalog } from './use-catalog';
import { routerSyncBlockerOf, useCountryLock } from './use-country-lock';
import { useDismissMultiToast, useMultiToasts } from './use-country-lock-toasts';
import { useDraftRows } from './use-draft-rows';
import { useDropDetachedUploads } from './use-drop-detached-uploads';
import { useInjectTarget } from './use-inject-target';
import { useMulti } from './use-multi';
import { multiChoices, useMultiBrand } from './use-multi-brand';
import { useNetwork } from './use-network';
import { useRestoreSelection } from './use-restore-selection';
import { useRouter } from './use-router';
import { routerModeBlockerOf, supportsRouterMode, useRouterMode } from './use-router-mode';

export function useCountryLockCore(bridge: QcBridge) {
  const draft = useDraftRows(bridge);
  // Antrean foto bukti milik draft (bukan milik tab, dialog, atau halaman): melepas tampilan tak membatalkan unggahan.
  const draftProof = useDraftProofUploads(draft.replace);
  useDropDetachedUploads(draft.rows, draftProof.uploads);
  const network = useNetwork(bridge);
  const router = useRouter(bridge);
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  const [routerModeStatus, setRouterModeStatus] = useState<RouterModeStatus | null>(null);
  const routerModeBlocker = routerModeBlockerOf(routerModeStatus);
  const lock = useCountryLock(
    bridge,
    draft,
    network.status,
    router.status,
    mode,
    routerModeBlocker,
  );
  const { state, bundle, brandId, tipe, routerRotation, heldCount, actions } = lock;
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
  const multiBrandChoices = multiChoices(
    bundle,
    catalog.snapshot?.catalog.items ?? [],
    supportsRouterMode(bridge),
  );
  const multiAvailable = multi.supported && multiBrandChoices.length > 0;
  const activeMode: 'single' | 'multi' = multiAvailable ? mode : 'single';
  const modeLocked = multiRunning || state.injecting;
  // Batch hidup di proses utama: tampilan yang dimuat ulang harus kembali ke Multi, kalau tidak operator terkunci di mode
  // Tunggal tanpa cara menghentikannya.
  useEffect(() => {
    if (multiRunning) setMode('multi');
  }, [multiRunning]);
  const multiBrand = useMultiBrand(bundle, multiBrandChoices, activeMode === 'multi');
  // Merk batch yang berjalan dipulihkan sesudah tampilan dimuat ulang.
  const batchBrandId = multiRunning ? multi.snapshot?.batch?.brandId : undefined;
  const pickMultiBrand = multiBrand.pick;
  // Merk Mikrotik baru tersedia sesudah katalog termuat; memilihnya lebih awal malah mengosongkannya.
  const batchBrandReady = multiBrandChoices.some((choice) => choice.brandId === batchBrandId);
  useEffect(() => {
    if (batchBrandId !== undefined && batchBrandReady) pickMultiBrand(batchBrandId);
  }, [batchBrandId, batchBrandReady, pickMultiBrand]);
  const routerMode = useRouterMode({
    bridge,
    brandId: activeMode === 'multi' ? (multiBrand.brand?.brandId ?? null) : brandId,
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
  useRestoreSelection({
    ready: bundle !== null && (!showTipe || catalog.snapshot !== null),
    selection: { brandId, tipeId: tipe?.id ?? null, firmwareCode: state.firmwareCode },
    restore: (saved) => {
      actions.select(saved.brandId, saved.firmwareCode);
      const item = catalog.snapshot?.catalog.items.find((entry) => entry.id === saved.tipeId);
      if (!item) return;
      actions.selectTipe(item);
      // Tipe tanpa firmware sendiri mengosongkan Firmware: kembalikan pilihan manualnya bila masih ada di bundel.
      const brand = profileOf(bundle, saved.brandId);
      const manual =
        brand !== null &&
        !resolveTypeApplication(item, bundle, saved.brandId).ok &&
        firmwaresOf(bundle, brand.driver, saved.brandId).some((f) => f.code === saved.firmwareCode);
      if (manual) actions.select(saved.brandId, saved.firmwareCode);
    },
  });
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
    multiBrandChoices,
    multiAvailable,
    activeMode,
    modeLocked,
    multiBrand,
    routerMode,
    target,
    showTipe,
    showTarget,
    missing,
    formComplete,
    brandChoices,
    brandSwitch,
  };
}

export type CountryLockCore = ReturnType<typeof useCountryLockCore>;
