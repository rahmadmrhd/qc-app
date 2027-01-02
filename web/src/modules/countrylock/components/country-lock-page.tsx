import { CREDENTIAL_TRY_BRIDGE_VERSION } from '@countrylock/bridge-channels';
// Halaman Country Lock: ruang kerja gaya editor (Task 9, menggantikan dua-kolom lama `WorkbenchLayout`). Dipasang
// hanya bila jembatan desktop tersedia (route `web/src/routes/country-lock.tsx` menampilkan `OpenInDesktop` di
// peramban). TANPA `HeadroomBar`: judul "Country Lock" ada di breadcrumb/header web (route/AppShell), bukan di sini.
// Kontrol ruang kerja (menu Layout, palet perintah) dititipkan ke navbar lewat `HeaderSlot`.

import type { DeviceWebTarget } from '@countrylock/bridge-contract';
import { bundleBlockerOf } from '@countrylock/bundle-hold';
import type { LabelFormat } from '@countrylock/ocr/label-format';
import { canInject } from '@countrylock/session-machine';
import { normalizeSerial } from '@shared/serials';
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { beginBusy } from '@/app/pwa/busy';
import { HeaderSlot } from '@/app/shell/header-slot';
import { useRowSelection } from '@/components/data-table';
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
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useSidebar } from '@/components/ui/sidebar';
import { getSession, isAuthenticated } from '@/modules/auth/session';
import { AUTO_INJECT_WARNING } from '../lib/auto-inject';
import { bundleBarLabel, bundleErrorMessage } from '../lib/bundle-messages';
import { firmwaresOf } from '../lib/bundle-profile';
import { describeDataItemSync } from '../lib/data-item-sync';
import {
  type BottomTab,
  DEFAULT_LAYOUT,
  type NamedPreset,
  PRESETS,
  SIZE_LIMITS,
} from '../lib/layout-prefs';
import { shiftCandidate } from '../lib/rotation-nav';
import { useCountryLockRuntime, wantCountryLock } from '../lib/runtime-store';
import { tipeOptionsFor } from '../lib/type-firmware';
import { loadLabelFormat, type OcrRotate, saveLabelFormat, useOcrPrefs } from '../ocr/ocr-prefs';
import { useAutoDeviceWeb } from '../use-auto-device-web';
import { CREDENTIALS_EXHAUSTED_MESSAGE, routerSyncBlockerOf } from '../use-country-lock';
import type { CountryLockCore } from '../use-country-lock-core';
import { useUnknownProblemToast } from '../use-country-lock-toasts';
import { useDeviceWeb } from '../use-device-web';
import { useMultiCredential } from '../use-multi-credential';
import { supportsOcrLink, toOcrRows, useOcrLink } from '../use-ocr-link';
import { useOverlayOpen } from '../use-overlay-open';
import { supportsBrandMove, supportsRouterRotation } from '../use-router-rotation';
import { type TerminalSpec, useTerminal } from '../use-terminal';
import { useViewerFold } from '../use-viewer-fold';
import { useWorkbenchHeight } from '../use-workbench-height';
import { useWorkbenchLayout } from '../use-workbench-layout';
import { BundleEmptyState } from './bundle-empty-state';
import { BundleSyncDialog } from './bundle-sync-dialog';
import { CredentialDialog } from './credential-dialog';
import { type DeviceWebForcedHidden, DeviceWebPanel } from './device-web-panel';
import { MultiPanel, multiRowOf } from './multi-panel';
import { NetworkCard } from './network-card';
import { LabelFormatDialog } from './ocr/label-format-dialog';
import { OcrCameraPanel } from './ocr/ocr-camera-panel';
import { OcrPhoneStatus } from './ocr/ocr-phone-status';
import { RecordDialog } from './record-dialog';
import { RouterCard } from './router-card';
import { RouterModeAlert, RouterModeDialog } from './router-mode-dialog';
import { RouterPortDialog, supportsRouterPort } from './router-port-dialog';
import { RouterSetupDialog, supportsRouterSetup } from './router-setup-dialog';
import { RouterSyncDialog, supportsRouterSync } from './router-sync-dialog';
import { TerminalPanel } from './terminal-panel';
import { UpdateAppButton } from './update-app-button';
import { BottomPanel } from './workbench/bottom-panel';
import { CommandPalette } from './workbench/command-palette';
import { buildCommands, type WorkbenchCommand } from './workbench/commands';
import { ControlPanel } from './workbench/control-panel';
import { CredentialSection } from './workbench/credential-section';
import { deviceDataFromMulti, deviceDataFromRecord } from './workbench/device-data';
import { DeviceDataPanel } from './workbench/device-data-panel';
import { DeviceStamp } from './workbench/device-stamp';
import { DraftPanel } from './workbench/draft-panel';
import { EditorArea } from './workbench/editor-area';
import { EmptyWorkbench } from './workbench/empty-workbench';
import { LogPanel } from './workbench/log-panel';
import { deviceLogLines, mergeDeviceLogs } from './workbench/merge-logs';
import { NavControls } from './workbench/nav-controls';
import { ResultPanel } from './workbench/result-panel';
import { SingleDeviceForm } from './workbench/single-device-form';
import { StatusBar, type StatusTone } from './workbench/status-bar';
import { useWorkbenchRange } from './workbench/use-workbench-range';
import { useWorkbenchShortcuts } from './workbench/use-workbench-shortcuts';
import { WorkbenchFrame } from './workbench/workbench-frame';

export { AUTO_INJECT_WARNING };

const LOCKED_MESSAGE = 'Inject sedang berjalan. Hentikan dulu sebelum ganti mode.';

/** Verdict jaringan/router -> warna bilah status; disederhanakan dari `COLOR_OF` (network-card.tsx) jadi satu peta
 *  generik yang dipakai keduanya (Task 9): 'ok' = sukses, kind yang masih memeriksa = info, kegagalan tegas =
 *  destructive, selain itu warning. Lihat catatan keputusan di laporan Task 9 ke koordinator. */
function toneOfKind(kind: string): StatusTone {
  if (kind === 'ok') return 'success';
  if (
    kind === 'checking' ||
    kind === 'no-bundle' ||
    kind === 'waiting-network' ||
    kind === 'searching'
  ) {
    return 'info';
  }
  if (kind === 'conflict' || kind === 'auth-failed') return 'destructive';
  return 'warning';
}

/** `useSidebar` melempar di luar `SidebarProvider` (tes halaman ini dirender tanpanya); pola sama dengan
 *  `useOptionalSidebar` di `modules/guide/components/tour/tour-overlay.tsx`. */
function useOptionalSidebar(): ReturnType<typeof useSidebar> | null {
  try {
    // biome-ignore lint/correctness/useHookAtTopLevel: useSidebar memanggil useContext tanpa syarat sebelum melempar; urutan hook tetap
    return useSidebar();
  } catch {
    return null;
  }
}

/** Halaman Country Lock mode tunggal/Multi; hanya dirender bila jembatan desktop tersedia. */
export function CountryLockPage({
  canRecord = false,
  signedIn = isAuthenticated(),
  canLink = false,
}: {
  /**
   * Boleh mencatat Serial Number di halaman ini: data pengguna termuat (di dalam AppShell) dan izin `serial: edit`.
   * Tanpa itu draft hanya tampil sebagai ringkasan hanya-baca (lihat `draftNote` di bawah: alasannya membedakan
   * belum masuk dari sudah masuk tanpa izin).
   */
  canRecord?: boolean;
  /** Dipakai hanya untuk membedakan dua alasan `draftNote` saat `!canRecord`; route tak pernah mengirimnya. */
  signedIn?: boolean;
  /** Sudah masuk dan berizin `countrylock: view`: sumber Ponsel untuk OCR Scan boleh dipakai. */
  canLink?: boolean;
}) {
  const core = useCountryLockRuntime();
  useEffect(() => wantCountryLock(), []);
  if (!core) {
    return <p className="p-4 text-sm text-muted-foreground">Memuat bundel Country Lock...</p>;
  }
  return (
    <CountryLockView core={core} canRecord={canRecord} signedIn={signedIn} canLink={canLink} />
  );
}

function CountryLockView({
  core,
  canRecord,
  signedIn,
  canLink,
}: {
  core: CountryLockCore;
  canRecord: boolean;
  signedIn: boolean;
  canLink: boolean;
}) {
  const workbenchHeight = useWorkbenchHeight();
  const {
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
  } = core;
  const networkHold = network.status?.held ?? null;
  const {
    state,
    bundle,
    bundleStatus,
    pendingBundle,
    brandId,
    profile,
    info,
    tipe,
    device,
    deviceConnected,
    loading,
    progress,
    credentialPrompt,
    credentialsExhausted,
    similarExhausted,
    canTestCredential,
    credentialQueue,
    injectBlocker,
    routerRotation,
    completedInterfaces,
    actions,
  } = lock;
  const [confirmAuto, setConfirmAuto] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [ocrPrefs, setOcrPrefs] = useOcrPrefs();
  const [formatOpen, setFormatOpen] = useState(false);
  const [formatRev, setFormatRev] = useState(0);
  // Langkah 3 (terapkan selisih router jump): dimiliki di sini, BUKAN di dalam `RouterCard` -- kartu itu hanya
  // dirender di dalam Popover bilah status, dan membuka dialog sebagai anaknya berisiko ikut tertutup saat Popover
  // menutup diri sendiri (lihat komentar `RouterCard.onApply`). `RouterSyncDialog` dirender sebagai saudara di bawah.
  const [syncOpen, setSyncOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [portOpen, setPortOpen] = useState(false);
  // Runtime sudah hidup sebelum halaman dibuka lagi: ulangi pemeriksaan "saat halaman dibuka", tanpa niat manual/paksa.
  const [reopened] = useState(() => !loading);
  useEffect(() => {
    if (!reopened) return;
    if (network.supported) void bridge.network.check().catch(() => undefined);
    if (router.supported) void bridge.router.check().catch(() => undefined);
    if (bridge.bundle) void bridge.bundle.sync().catch(() => undefined);
    if (catalog.supported) void bridge.catalog.refresh().catch(() => undefined);
  }, [reopened, bridge, network.supported, router.supported, catalog.supported]);
  const deviceWeb = useDeviceWeb(bridge);
  const terminal = useTerminal(bridge);
  const [viewTarget, setViewTarget] = useState<DeviceWebTarget | null>(null);
  const [selectedMac, setSelectedMac] = useState<string | null>(null);
  useUnknownProblemToast();
  const viewerFold = useViewerFold();
  // Ganti mode (oleh operator atau jatuh sendiri) melepas penampil, pilihan baris, dan terminal mode lama. Dideklarasikan
  // sebelum `useAutoDeviceWeb` agar tak menutup penampil yang baru dibuka otomatis.
  const shownModeRef = useRef(activeMode);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya saat mode berganti
  useEffect(() => {
    if (shownModeRef.current === activeMode) return;
    shownModeRef.current = activeMode;
    setSelectedMac(null);
    setViewTarget(null);
    deviceWeb.close();
    terminal.end();
  }, [activeMode]);
  const viewedDevice =
    activeMode === 'multi' && viewTarget?.kind === 'multi'
      ? multi.snapshot?.devices.find((device) => device.mac === viewTarget.mac)
      : undefined;
  // Mode tunggal: penampil terbuka sendiri begitu ping hijau. Kedua mode: dibuka ulang tiap ping merah lalu hijau lagi.
  useAutoDeviceWeb({
    device: deviceWeb,
    target:
      activeMode === 'multi' ? viewTarget : brandId === null ? null : { kind: 'single', brandId },
    epoch: activeMode === 'multi' ? (viewedDevice?.ip ?? null) : (bundle?.number ?? null),
    reachable:
      activeMode === 'multi'
        ? viewedDevice?.pingable === true && viewedDevice.status !== 'disconnected'
        : state.devicePingable,
    blocked: activeMode === 'multi' ? viewedDevice?.status === 'injecting' : state.injecting,
    onOpen: setViewTarget,
  });
  const overlayOpen = useOverlayOpen();
  const supportsCredentialTry = (bridge?.version ?? 0) >= CREDENTIAL_TRY_BRIDGE_VERSION;
  const ocrSupported = credentialQueue.ocrSupported;
  const ocrEnabled = ocrSupported && ocrPrefs.enabled;
  const linkSupported = ocrSupported && supportsOcrLink(bridge);
  // Tanpa sambungan ponsel, pilihan `phone` yang tersimpan berlaku seperti Kamera komputer.
  const ocrSource = linkSupported && canLink ? ocrPrefs.source : 'computer';
  // formatRev memicu baca ulang sesudah format disimpan; brandId berganti otomatis memuat format Merk baru.
  void formatRev;
  const ocrFormat = loadLabelFormat(brandId ?? '');
  const selectedBrandName = brandChoices.find((b) => b.brandId === brandId)?.name;
  function saveOcrFormat(next: LabelFormat) {
    if (brandId === null) return;
    saveLabelFormat(brandId, next);
    setFormatRev((rev) => rev + 1);
  }
  const ocrLink = useOcrLink({
    bridge,
    enabled: linkSupported && canLink && ocrPrefs.enabled,
    snapshot: {
      mode: activeMode,
      brandId: brandId ?? '',
      brandName: selectedBrandName ?? '',
      format: ocrFormat,
      source: ocrSource,
      rows: toOcrRows(credentialQueue.rows),
    },
    addScan: credentialQueue.addScan,
    add: credentialQueue.add,
    update: credentialQueue.update,
    remove: credentialQueue.remove,
    onFormat: saveOcrFormat,
    onCamera: (open) => {
      if (open) setOcrPrefs({ source: 'phone' });
    },
  });
  const multiCredential = useMultiCredential({
    bridge,
    devices: multi.snapshot?.devices ?? [],
    brand:
      activeMode === 'multi' && multiRunning && supportsCredentialTry
        ? (profile?.driver ?? null)
        : null,
    username: profile?.username ?? '',
    canAutoOpen: !overlayOpen && !ocrEnabled,
  });
  // --- Susunan ruang kerja, kredensial, dan rentang ------------------------------------------
  const layout = useWorkbenchLayout(isAuthenticated() ? getSession().email : null);
  // Fix item 7 (putaran perbaikan review): `PRESETS[name].collapseAppSidebar` (Task 9 langkah 3) belum pernah
  // diterapkan di mana pun — `layout.applyPreset` murni data, tak tahu apa pun soal sidebar aplikasi. Dibungkus di
  // sini (satu-satunya titik yang menerapkan preset: menu Layout lewat `NavControls`, palet perintah lewat
  // `commands`, dan pintasan `Ctrl+Alt+V` "Fokus penampil" yang baru, fix item 6) agar ketiganya otomatis melipat
  // sidebar aplikasi ke rel saat preset itu menandainya, tanpa melacak tiap titik panggilan sendiri-sendiri.
  const appSidebar = useOptionalSidebar();
  const applyPreset = useCallback(
    (name: NamedPreset) => {
      layout.applyPreset(name);
      if (PRESETS[name].collapseAppSidebar) appSidebar?.setOpen(false);
    },
    [layout, appSidebar],
  );
  const [panelOpenMobile, setPanelOpenMobile] = useState(false);
  const [credentialsOpen, setCredentialsOpen] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // "Perbesar panel bawah": murni UI sementara, bukan bagian `LayoutPrefs` yang diingat (tidak disimpan).
  const [bottomMaxed, setBottomMaxed] = useState(false);
  const [savedBottomSize, setSavedBottomSize] = useState<number | null>(null);
  const multiSelection = useRowSelection('multi-devices');
  const rangeRef = useRef<HTMLDivElement>(null);
  const range = useWorkbenchRange(rangeRef);
  const wide = range === 'wide';
  const small = range === 'small';

  function handleModeChange(next: 'single' | 'multi') {
    if (next === activeMode) return;
    if (modeLocked) {
      toast.warning(LOCKED_MESSAGE);
      return;
    }
    if (next === 'multi' && !multiAvailable) return;
    toast.success(`Mode ${next === 'multi' ? 'Multi' : 'Tunggal'} aktif`);
    routerMode.offer(next);
    setMode(next);
  }

  /** Tombol Tutup: sasaran ikut dilepas agar perangkat Multi yang sengaja ditutup tak terbuka lagi sendiri. */
  function closeViewer() {
    setViewTarget(null);
    deviceWeb.close();
  }

  /** Mode tunggal: membuka lagi penampil yang ditutup operator (tanpa ini harus menunggu ping merah lalu hijau). */
  function reopenViewer() {
    if (brandId === null) return;
    const t: DeviceWebTarget = { kind: 'single', brandId };
    setViewTarget(t);
    void deviceWeb.open(t);
  }

  function viewMulti(mac: string) {
    const t: DeviceWebTarget = { kind: 'multi', mac };
    setViewTarget(t);
    viewerFold.setOpen(true);
    void deviceWeb.open(t);
  }

  function selectMultiRow(mac: string) {
    setSelectedMac(mac);
    viewMulti(mac);
  }

  /** Membuka bagian "Kredensial" terfokus (Task 13): dibuka lipatannya DAN panel kontrolnya sendiri
   *  ditampilkan bila sedang tersembunyi — tombol "Isi kredensial…" di baris Multi yang kredensialnya habis harus
   *  benar-benar membawa operator ke sana, bukan hanya membuka lipatan di balik panel yang tak terlihat.
   *  Jembatan TANPA kolam kredensial (Task 15; `credentialQueue.supported === false`) tak punya bagian "Kredensial
   *  tambahan" yang berguna (hanya catatan "perlu pembaruan aplikasi") — tombol "Kredensial" pada mode Tunggal harus
   *  tetap membuka dialog kredensial LAMA (`actions.openCredentials`, lihat `use-country-lock.ts`), satu-satunya
   *  jalan operator mengubah kredensial di jembatan lama (sebelumnya regresi: tombol itu hanya membuka bagian yang
   *  tak berguna, operator tak dapat lagi mengisi kredensial sama sekali). */
  function openCredentials() {
    // Ada perangkat yang bisa diuji (atau jembatan lama): dialog. Selain itu tampilkan antrean dan fokuskan judulnya,
    // karena bagiannya bisa sudah terbuka sehingga klik tanpa ini tidak mengubah apa pun.
    if (activeMode === 'single' && (canTestCredential || !credentialQueue.supported)) {
      actions.openCredentials();
      return;
    }
    setCredentialsOpen(true);
    requestAnimationFrame(() => {
      const header = document.getElementById('control-panel-credentials');
      header?.scrollIntoView?.({ block: 'nearest' });
      header?.focus();
    });
    if (wide) {
      if (!layout.prefs.showPanel) layout.setFlag('showPanel', true);
    } else {
      setPanelOpenMobile(true);
    }
  }

  function showTerminal() {
    layout.setBottomTab('terminal');
    if (!layout.prefs.showBottom) layout.setFlag('showBottom', true);
  }

  function openTerminal(spec: TerminalSpec) {
    showTerminal();
    terminal.open(spec);
  }

  function openRouterTerminal() {
    openTerminal({ target: { kind: 'router' }, label: 'Router jump' });
  }

  function openMultiTerminal(mac: string) {
    const found = multi.snapshot?.devices.find((d) => d.mac === mac);
    if (!found || !profile) return;
    openTerminal({
      target: { kind: 'multi', mac },
      label: `Perangkat ${found.ip}`,
      device: {
        brand: profile.driver,
        host: found.ip,
        username: profile.username,
      },
    });
  }

  function toggleBottomMax() {
    if (bottomMaxed) {
      layout.setSizes({ bottom: savedBottomSize ?? DEFAULT_LAYOUT.sizes.bottom });
      setBottomMaxed(false);
    } else {
      setSavedBottomSize(layout.prefs.sizes.bottom);
      layout.setSizes({ bottom: SIZE_LIMITS.bottom.max });
      setBottomMaxed(true);
    }
  }

  /** Rotasi interface (G2, Task 7 Step 19): dipakai palet perintah DAN pintasan `Ctrl+Alt+[`/`Ctrl+Alt+]`. */
  function rotateInterface(direction: 'prev' | 'next') {
    const target = shiftCandidate(
      routerRotation.candidates,
      routerRotation.status?.activePort ?? null,
      direction,
    );
    if (target !== null) void routerRotation.switchTo(target);
  }

  useWorkbenchShortcuts(
    {
      palette: () => setPaletteOpen(true),
      bottom: () => layout.setFlag('showBottom', !layout.prefs.showBottom),
      bottomMax: toggleBottomMax,
      panel: () => layout.setFlag('showPanel', !layout.prefs.showPanel),
      // Fix item 6 (putaran perbaikan review): `Ctrl+Alt+V` sudah dikenali `shortcutAction` (-> 'focusViewer') tapi
      // tanpa handler terdaftar di sini, jadi pintasan itu mati. Diisi dengan preset "Fokus penampil" (lewat
      // `applyPreset` yang juga melipat sidebar aplikasi, fix item 7) — sama dengan menu Layout dan palet perintah.
      focusViewer: () => applyPreset('Fokus penampil'),
      mode: () => handleModeChange(activeMode === 'single' ? 'multi' : 'single'),
      inject: () => {
        if (activeMode === 'single') actions.inject();
        else multi.actions.injectAll();
      },
      // Rotasi interface (G2, Task 7 Step 19): handler sama dengan butir palet perintah di atas.
      interfacePrev: () => rotateInterface('prev'),
      interfaceNext: () => rotateInterface('next'),
    },
    !paletteOpen,
  );

  // Ketikan di terminal tak sampai ke penghitung diam `useAutoUiReload`, jadi sesi hidup ikut menahan muat ulang.
  const terminalLive = terminal.session !== null && terminal.session.state !== 'closed';
  useEffect(() => (terminalLive ? beginBusy('reload') : undefined), [terminalLive]);
  if (loading) {
    return <p className="p-4 text-sm text-muted-foreground">Memuat bundel Country Lock...</p>;
  }

  const deviceIp = profile?.modes.single.ip ?? '';
  const missingDeviceIp = profile !== null && deviceIp === '';
  const syncError = bundleStatus && bundle ? bundleErrorMessage(bundleStatus) : null;
  const catalogItems = catalog.snapshot?.catalog.items ?? [];
  const tipeItems = tipeOptionsFor(catalogItems, profile);
  const firmwareChoices = profile ? firmwaresOf(bundle, profile.driver, profile.brandId) : [];
  const catalogReady = catalog.snapshot !== null;
  const activeMac = viewTarget?.kind === 'multi' ? viewTarget.mac : null;
  const viewerBlocked =
    activeMode === 'single'
      ? state.injecting
      : activeMac !== null &&
        multi.snapshot?.devices.some(
          (device) => device.mac === activeMac && device.status === 'injecting',
        ) === true;
  const panelOverlayOpen = !wide && panelOpenMobile;
  const forcedHidden: DeviceWebForcedHidden | undefined = dragging
    ? 'drag'
    : panelOverlayOpen
      ? 'panel-overlay'
      : !layout.prefs.showWeb
        ? 'web-off'
        : undefined;
  const viewerPanel = deviceWeb.supported ? (
    <DeviceWebPanel
      device={{ ...deviceWeb, close: closeViewer }}
      fold={viewerFold}
      blocked={viewerBlocked}
      activeMac={activeMac}
      forcedHidden={forcedHidden}
      onOpenInBrowser={(mac) => void multi.actions.openWeb(mac)}
      onRetry={() => viewTarget && void deviceWeb.open(viewTarget)}
      onReopen={
        activeMode === 'single' && state.devicePingable && !state.injecting
          ? reopenViewer
          : undefined
      }
    />
  ) : null;

  // Potongan markup Multi (fungsi biasa, bukan JSX: lihat komentar `multi-panel.tsx`); hanya dihitung bila mode Multi
  // AKTIF dan bundel sudah ada (`MultiPanel` mewajibkan `BundleDto`, bukan `null`), jadi TypeScript yang menyempitkan
  // tipenya — tanpa cast `as never`.
  /** Bukti inject yang bertahan sesudah aplikasi dibuka lagi: hasil di baris draft. */
  const injectedSerials = new Set(
    draft.rows.filter((row) => row.inject?.outcome === 'success').map((row) => row.serial),
  );
  const multiParts =
    activeMode === 'multi' && bundle !== null
      ? MultiPanel({
          multi,
          form: {
            brandId,
            tipe,
            firmwareCode: state.firmwareCode,
            target: target.pendingTarget,
            complete: formComplete,
          },
          startHeld:
            bundleBlockerOf(bundleStatus) !== null ||
            networkHold !== null ||
            routerModeBlocker !== null,
          selectedMac,
          onSelectRow: selectMultiRow,
          selection: multiSelection,
          // Jembatan lama tanpa uji kredensial: tetap ke panel kredensial.
          onOpenCredentials: supportsCredentialTry ? multiCredential.open : openCredentials,
          injectedSerials,
          onTerminal: terminal.supported ? openMultiTerminal : undefined,
        })
      : null;
  // Pesan penahan di bawah form, sama di kedua mode. Selama batch berjalan isinya alasan dari mesin Multi.
  const draftLoading = draft.status === 'loading';
  const holdMessage = multiRunning
    ? (multi.snapshot?.blockedReason ?? null)
    : !draftLoading
      ? injectBlocker
      : activeMode === 'multi'
        ? (bundleBlockerOf(bundleStatus) ?? networkHold ?? routerModeBlocker)
        : null;

  const deviceCard = (
    <SingleDeviceForm
      state={state}
      info={info}
      profile={profile}
      tipe={tipe}
      showTipe={showTipe}
      showTarget={showTarget}
      brandChoices={brandChoices}
      brandId={brandId}
      tipeItems={tipeItems}
      firmwareChoices={firmwareChoices}
      target={target}
      catalogReady={catalogReady}
      deviceIp={deviceIp}
      missingDeviceIp={missingDeviceIp}
      routerSupported={router.supported}
      routerRotationSupported={supportsRouterRotation(bridge)}
      routerRotation={routerRotation}
      // Diisi G6 (Task 8, use-country-lock.ts) dari hasil inject sukses; kosong di awal sesi dan tiap kali hook
      // ini dipasang ulang (bukan disk, lihat dok `UseCountryLock.completedInterfaces`).
      completedInterfaces={completedInterfaces}
      formComplete={formComplete}
      injectBlocker={injectBlocker}
      holdMessage={holdMessage}
      mode={activeMode}
      modeChoosable={multiAvailable || activeMode === 'multi'}
      modeLocked={modeLocked}
      onModeChange={handleModeChange}
      // Di Multi port tidak diikutkan (`RouterModeAlert` yang menawarkan), jadi Merk tak pernah dikunci.
      brandMoveSupported={activeMode === 'multi' || supportsBrandMove(bridge)}
      brandChecking={brandSwitch.checking}
      onSelectBrand={(id) => {
        if (activeMode === 'multi') actions.select(id, null);
        else void brandSwitch.request(id);
      }}
      onSelectTipe={actions.selectTipe}
      onSelectFirmware={(code) => {
        if (brandId) actions.select(brandId, code);
      }}
      onToggleAutoInject={(checked) => {
        if (checked) setConfirmAuto(true);
        else actions.toggleAuto(false);
      }}
      onInject={actions.inject}
      onOpenCredentials={openCredentials}
      // Auto Inject + Inject pindah ke footer panel kontrol (selalu terlihat, sejajar dengan Inject All Multi):
      // tanpa ini kartu dan footer akan menampilkan DUA tombol "Inject" sekaligus.
      hideInjectRow
    />
  );

  // --- Panel kontrol --------------------------------------------------------------------------
  const footer =
    activeMode === 'single' ? (
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Checkbox
            id="country-lock-auto"
            checked={state.autoInject}
            onCheckedChange={(checked) => {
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
      </div>
    ) : (
      (multiParts?.footer ?? null)
    );

  const controlPanel = bundle ? (
    <ControlPanel
      sections={{
        target: (
          <>
            <RouterModeAlert
              status={routerModeStatus}
              disabled={modeLocked || (activeMode === 'single' && brandSwitch.following)}
              applying={routerMode.applying}
              onApply={() => void routerMode.start()}
            />
            {activeMode === 'single' && credentialsExhausted && !ocrEnabled ? (
              <Alert color="destructive">
                <TriangleAlert aria-hidden />
                <AlertDescription>{CREDENTIALS_EXHAUSTED_MESSAGE}</AlertDescription>
              </Alert>
            ) : null}
            {deviceCard}
          </>
        ),
        targetTitle: activeMode === 'single' ? 'Perangkat target' : 'Konfigurasi batch',
        credentials: (
          <CredentialSection
            rows={credentialQueue.rows}
            supported={credentialQueue.supported}
            ocr={
              ocrSupported
                ? {
                    enabled: ocrPrefs.enabled,
                    format: ocrFormat,
                    formatDisabled: brandId === null,
                    onToggle: (enabled) => setOcrPrefs({ enabled }),
                    onEditFormat: () => setFormatOpen(true),
                    link: linkSupported
                      ? {
                          source: ocrSource,
                          phoneDisabledReason: canLink
                            ? undefined
                            : signedIn
                              ? 'Ponsel butuh izin Country Lock dan data pengguna termuat.'
                              : 'Masuk dulu untuk memakai ponsel.',
                          onSourceChange: (source) => setOcrPrefs({ source }),
                          status:
                            ocrSource === 'phone' ? (
                              <OcrPhoneStatus bridge={bridge} link={ocrLink} />
                            ) : undefined,
                        }
                      : undefined,
                  }
                : undefined
            }
            manualNotice={
              ocrEnabled && activeMode === 'single' && credentialsExhausted
                ? {
                    message: similarExhausted
                      ? 'Jatah huruf mirip habis. Scan ulang stiker atau ketik manual.'
                      : 'Login perangkat ditolak. Scan stiker atau ketik manual.',
                    onManual: actions.openCredentials,
                  }
                : ocrEnabled &&
                    activeMode === 'multi' &&
                    multiRunning &&
                    multiCredential.exhaustedMac !== null
                  ? {
                      message: 'Login perangkat ditolak. Scan stiker atau ketik manual.',
                      onManual: () => {
                        const mac = multiCredential.exhaustedMac;
                        if (supportsCredentialTry && mac !== null) multiCredential.open(mac);
                        else openCredentials();
                      },
                    }
                  : null
            }
            onAdd={(c) =>
              void credentialQueue.add(c).catch((cause: unknown) => {
                toast.error(cause instanceof Error ? cause.message : 'Gagal menambah kredensial.');
              })
            }
            onUpdate={(id, c) =>
              void credentialQueue.update(id, c).catch((cause: unknown) => {
                toast.error(cause instanceof Error ? cause.message : 'Gagal menyimpan kredensial.');
              })
            }
            onRemove={(id) =>
              void credentialQueue.remove(id).catch((cause: unknown) => {
                toast.error(cause instanceof Error ? cause.message : 'Gagal menghapus kredensial.');
              })
            }
            onRemoveAll={(ids) =>
              void Promise.allSettled(ids.map((id) => credentialQueue.remove(id))).then((done) => {
                const removed = done.filter((result) => result.status === 'fulfilled').length;
                if (removed < ids.length) {
                  toast.error(`${removed} dari ${ids.length} kredensial dihapus.`, {
                    description: 'Sisanya sudah berubah atau sedang dipakai inject.',
                  });
                }
              })
            }
            open={credentialsOpen}
            onToggle={() => setCredentialsOpen((o) => !o)}
          />
        ),
      }}
      footer={footer}
      onHide={() => layout.setFlag('showPanel', false)}
    />
  ) : null;

  // --- Editor (penampil/tabel) -----------------------------------------------------------------
  // `showPanelButton`/`onShowPanel`/`onToggleWeb`: fix item 5 (putaran perbaikan review) — toolbar pindah ke
  // `WorkbenchFrame` sendiri (baris permanen, butir 68), jadi dikirim ke sana, BUKAN lagi ke `EditorArea`.
  const showPanelButton = wide ? !layout.prefs.showPanel : !panelOpenMobile;
  const onShowPanel = () => (wide ? layout.setFlag('showPanel', true) : setPanelOpenMobile(true));
  const onToggleWeb = () => layout.setFlag('showWeb', !layout.prefs.showWeb);

  const nextRotate = (current: OcrRotate): OcrRotate => ((current + 90) % 360) as OcrRotate;
  const ocrPanel =
    ocrEnabled && ocrSource === 'computer' ? (
      <OcrCameraPanel
        cameraId={ocrPrefs.cameraId}
        rotate={ocrPrefs.rotate}
        format={ocrFormat}
        onCameraChange={(cameraId) => setOcrPrefs({ cameraId })}
        onRotate={() => setOcrPrefs({ rotate: nextRotate(ocrPrefs.rotate) })}
        onClose={() => setOcrPrefs({ enabled: false })}
        onAddScan={credentialQueue.addScan}
      />
    ) : undefined;

  const editor = (toolbar: ReactNode) => (
    <EditorArea
      toolbar={toolbar}
      multi={activeMode === 'multi' && !small}
      showWeb={layout.prefs.showWeb}
      multiRatio={layout.prefs.sizes.multi}
      onMultiRatioChange={(ratio) => layout.setSizes({ multi: ratio })}
      selected={activeMode === 'multi' && !small ? multiParts?.selected : undefined}
      deviceTable={activeMode === 'multi' && !small ? multiParts?.deviceTable : undefined}
      web={viewerPanel}
    />
  );
  const editorLeft = activeMode === 'multi' ? multiParts?.deviceTable : undefined;

  // --- Panel bawah -------------------------------------------------------------------------------
  const selectedMultiDevice =
    activeMode === 'multi' && selectedMac !== null
      ? (multi.snapshot?.devices.find((d) => d.mac === selectedMac) ??
        multiSeen.current.get(selectedMac)?.device ??
        null)
      : null;
  const selectedMultiConnected =
    selectedMultiDevice !== null &&
    selectedMultiDevice.status !== 'disconnected' &&
    multi.snapshot?.devices.some((d) => d.mac === selectedMac) === true;
  const stamp =
    activeMode === 'single' ? (
      device ? (
        <DeviceStamp
          name={[device.interface, `SN ${device.serial}`].filter((part) => part !== '').join(' · ')}
          connected={deviceConnected}
          updatedAt={device.updatedAt}
        />
      ) : null
    ) : selectedMultiDevice ? (
      <DeviceStamp
        name={[
          selectedMultiDevice.ip,
          selectedMultiDevice.serial && `SN ${selectedMultiDevice.serial}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        connected={selectedMultiConnected}
        updatedAt={multiSeen.current.get(selectedMultiDevice.mac)?.at ?? Date.now()}
      />
    ) : null;
  const resultNode =
    activeMode === 'single' ? (
      <ResultPanel
        mode="single"
        progress={progress}
        last={device?.last ?? null}
        onCancel={actions.cancel}
      />
    ) : (
      <ResultPanel
        mode="multi"
        progress={null}
        last={null}
        counts={multi.snapshot?.counts}
        message={multi.snapshot?.message}
        onCancel={() => multi.actions.cancelAll()}
      />
    );
  // Fix item 8 (putaran perbaikan review): spek §5.6 ("Log: ... Multi = log baris Multi yang sedang dipilih di
  // tabel, BUKAN LAGI gabungan semua perangkat") — sebelumnya `mergeDeviceLogs(multi.snapshot?.devices ?? [])`
  // menggabung SEMUA perangkat tanpa memandang baris yang dipilih. Diperbaiki ke log baris terpilih saja (atau
  // kosong bila belum ada baris terpilih); `mergeDeviceLogs` tetap dipakai sebagai pengurai `[HH:MM:SS]` -> `LogLine`.
  const logLines =
    activeMode === 'single'
      ? deviceLogLines(device?.log ?? [], device?.interface || (device?.address ?? ''))
      : mergeDeviceLogs(selectedMultiDevice ? [selectedMultiDevice] : []);
  const sshLines =
    activeMode === 'single'
      ? deviceLogLines(device?.ssh ?? [], device?.address ?? '')
      : mergeDeviceLogs(
          selectedMultiDevice
            ? [{ ip: selectedMultiDevice.ip, log: selectedMultiDevice.sshLog ?? [] }]
            : [],
        );
  // Alasan ditampilkan HANYA saat `!canRecord` (lihat `DraftPanel`): membedakan belum masuk dari sudah masuk tanpa
  // izin `serial: edit` (regresi yang ditemukan dan diperbaiki saat menulis ulang `country-lock-page.test.tsx`;
  // `DraftSummary` lama di HEAD punya teks yang sama, lihat `git show HEAD:.../draft-summary.tsx`).
  const draftNote = canRecord
    ? 'Belum diunggah ke Daftar Serial Number. Hasil inject disimpan di komputer ini.'
    : `${
        signedIn
          ? 'Akun ini tidak punya izin mencatat Serial Number'
          : 'Masuk dulu untuk mencatat ke Daftar Serial Number'
      }. Hasil inject disimpan di komputer ini.`;
  const singleInDraft =
    device !== null &&
    draft.rows.some((row) => normalizeSerial(row.serial) === normalizeSerial(device.serial));
  // Fix item 9 (putaran perbaikan review, investigasi Review Focus 5): `status` sebelumnya SELALU `''`, dan
  // `country`/`credentialSource` tak pernah dikirim sama sekali — PADAHAL `MultiDeviceDto` (snapshot engine)
  // SUDAH memuat ketiganya (`status`, `country`, `credentialSource`; lihat `countrylock/src/multi/snapshot.ts`).
  // Bukan data yang hilang dari mesin, hanya tak diteruskan di titik ini. Diperbaiki: `status` memakai label yang
  // SAMA dengan tabel (`multiRowOf`, termasuk catatan "belum tercatat di draft" dsb.), `country` dan
  // `credentialSource` diteruskan langsung. Firmware dan "Aktivitas terakhir" TETAP "—": `MultiDeviceDto` memang
  // tidak punya bidang firmware atau stempel waktu aktivitas sama sekali (bukan kelalaian pengkabelan, data itu
  // tidak ada di snapshot engine Multi) — dilaporkan sebagai temuan, bukan diperbaiki di sini (N2: mesin tak disentuh).
  const dataRows =
    activeMode === 'single'
      ? device
        ? deviceDataFromRecord(device, singleInDraft)
        : []
      : selectedMultiDevice
        ? deviceDataFromMulti({
            mac: selectedMultiDevice.mac,
            ip: selectedMultiDevice.ip,
            model: selectedMultiDevice.model,
            serial: selectedMultiDevice.serial,
            status: multiRowOf(selectedMultiDevice, multi.unrecorded, injectedSerials).status,
            credentialsExhausted: selectedMultiDevice.credentialsExhausted,
            country: selectedMultiDevice.country,
            credentialSource: selectedMultiDevice.credentialSource,
          })
        : [];

  // Tab Terminal hanya ada selama ada sesi (yang sudah putus tetap tampil agar alasannya terbaca).
  const hasTerminal = terminal.session !== null;
  const bottomPanel = (
    <BottomPanel
      tab={layout.prefs.bottomTab === 'terminal' && !hasTerminal ? 'hasil' : layout.prefs.bottomTab}
      onTab={(tab: BottomTab) => layout.setBottomTab(tab)}
      counts={{ log: logLines.length, draft: draft.rows.length }}
      maximized={bottomMaxed}
      onToggleMax={toggleBottomMax}
      onClose={() => layout.setFlag('showBottom', false)}
      stamp={stamp}
      result={resultNode}
      ssh={<LogPanel lines={sshLines} label="Log SSH" empty="Belum ada log SSH." />}
      log={<LogPanel lines={logLines} colored />}
      draft={
        <DraftPanel
          draft={{
            rows: draft.rows,
            replace: draft.replace,
            saveFailed: draft.saveFailed,
            proof: draftProof,
          }}
          active={layout.prefs.showBottom && layout.prefs.bottomTab === 'draft' && !recordOpen}
          catalog={catalog.snapshot?.catalog ?? null}
          canRecord={canRecord}
          note={draftNote}
          onRecord={() => setRecordOpen(true)}
        />
      }
      data={
        <>
          {terminal.supported &&
          activeMode === 'single' &&
          brandId !== null &&
          profile &&
          deviceIp !== '' ? (
            <div className="border-b px-3 py-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                color="primary"
                disabled={state.injecting}
                onClick={() =>
                  openTerminal({
                    target: { kind: 'single', brandId },
                    label: `Perangkat ${deviceIp}`,
                    device: { brand: profile.driver, host: deviceIp, username: profile.username },
                  })
                }
              >
                Terminal
              </Button>
            </div>
          ) : null}
          <DeviceDataPanel rows={dataRows} />
        </>
      }
      terminal={hasTerminal ? <TerminalPanel terminal={terminal} /> : undefined}
    />
  );

  // --- Bilah status --------------------------------------------------------------------------
  const dataItemSync = catalog.status ? describeDataItemSync(catalog.status) : null;
  function statusItem(id: string) {
    if (id === 'multi') {
      layout.setBottomTab('hasil');
      if (!layout.prefs.showBottom) layout.setFlag('showBottom', true);
      return;
    }
    if (wide) {
      if (!layout.prefs.showPanel) layout.setFlag('showPanel', true);
    } else {
      setPanelOpenMobile(true);
    }
  }
  // Label pendek (titik warna membawa penekanan, bukan teks): pesan verdict PENUH pindah ke `detail` (Popover),
  // sesuai mockup final (lihat catatan revisi 2026-12-10 di `status-bar.tsx`). Saat sehat, tampilkan info ringkas
  // (IP komputer / nama router) seperti mockup ("Jaringan 192.168.88.3/24", "Router Country Lock - 03").
  const networkExpected = network.status?.verdict.kind === 'ok' ? network.status.expected : null;
  const networkLabel = networkExpected
    ? `Jaringan ${networkExpected.computerIp}/${networkExpected.prefixLength}`
    : 'Jaringan';
  const routerIdentity =
    router.status?.verdict.kind === 'ok' && router.status.router
      ? router.status.router.identity
      : null;
  // Label pendek bar status bawaan ("Router", bukan "Router jump" — itu judul kartu RouterCard di dalam Popover,
  // berbeda teks agar tak bertabrakan saat dicari di test/pembaca layar).
  const routerOutOfSync = routerSyncBlockerOf(router.status) !== null;
  const routerVerdictTone =
    router.supported && router.status ? toneOfKind(router.status.verdict.kind) : 'info';
  const routerWarning = routerOutOfSync
    ? ' · belum sinkron'
    : router.status?.router?.idleDhcpBridges?.length
      ? ' · DHCP nonaktif'
      : '';
  // Kegagalan tegas (konflik, sandi ditolak) tetap merah; selain itu belum sinkron atau DHCP nonaktif = peringatan.
  const routerTone: StatusTone =
    routerWarning !== '' && routerVerdictTone !== 'destructive' ? 'warning' : routerVerdictTone;
  const routerLabel = `${routerIdentity ? `Router ${routerIdentity}` : 'Router'}${routerWarning}`;
  // Rincian (Popover) hanya ditawarkan bila benar-benar ada sesuatu untuk ditunjukkan: sama dengan aturan
  // `networkVisible`/`routerVisible` lama di `connection-card.tsx` (dihapus setelah pindah ke bilah status) —
  // "tidak didukung" ATAU belum ada bundel aktif (`verdict.kind === 'no-bundle'`) = tanpa Popover.
  const networkDetail =
    network.supported && network.status && network.status.verdict.kind !== 'no-bundle' ? (
      <NetworkCard network={network} />
    ) : undefined;
  const routerDetail =
    router.supported && router.status && router.status.verdict.kind !== 'no-bundle' ? (
      <RouterCard
        router={router}
        onApply={supportsRouterSync(bridge) ? () => setSyncOpen(true) : undefined}
        onSetup={supportsRouterSetup(bridge) ? () => setSetupOpen(true) : undefined}
        onAddPort={supportsRouterPort(bridge) ? () => setPortOpen(true) : undefined}
        onTerminal={terminal.supported ? openRouterTerminal : undefined}
      />
    ) : undefined;
  const statusBar = (
    <StatusBar
      network={{
        tone: !network.supported
          ? 'info'
          : network.status
            ? toneOfKind(network.status.verdict.kind)
            : 'info',
        label: networkLabel,
        detail: networkDetail,
      }}
      router={{
        tone: routerTone,
        label: routerLabel,
        detail: routerDetail,
      }}
      modeLabel={activeMode === 'single' ? 'Tunggal' : 'Multi'}
      layoutLabel={`Layout: ${layout.prefs.preset}`}
      multiCounts={activeMode === 'multi' ? multi.snapshot?.counts : undefined}
      dataItemLabel={dataItemSync?.text ?? 'Data Tipe: tidak didukung'}
      bundleLabel={bundle ? bundleBarLabel(bundleStatus, bundle.number, pendingBundle) : undefined}
      bundleBusy={bundleStatus?.state === 'syncing'}
      onSyncBundle={actions.syncBundle}
      onSyncDataItem={() => void catalog.refresh()}
      onItem={statusItem}
    />
  );

  // --- Palet perintah ------------------------------------------------------------------------
  const commands: WorkbenchCommand[] = buildCommands({
    inject: () => (activeMode === 'single' ? actions.inject() : multi.actions.injectAll()),
    injectAll: () => multi.actions.injectAll(),
    setMode: handleModeChange,
    togglePanel: () => layout.setFlag('showPanel', !layout.prefs.showPanel),
    toggleBottom: () => layout.setFlag('showBottom', !layout.prefs.showBottom),
    toggleWeb: () => layout.setFlag('showWeb', !layout.prefs.showWeb),
    // Fix item 7: lewat wrapper `applyPreset` (bukan `layout.applyPreset` mentah) agar preset "Fokus penampil" dari
    // palet perintah juga melipat sidebar aplikasi.
    applyPreset,
    syncBundle: () => actions.syncBundle(),
    syncCatalog: () => void catalog.refresh(),
    recheckNetwork: () => void network.check(),
    // Selama batch berjalan "Inject All" tetap ada walau Tipe di form tak lagi paralel.
    multiAvailable: multiAvailable || activeMode === 'multi',
    // Rotasi interface (G2, Task 7 Step 19): hanya ditawarkan di Mode Tunggal dengan jembatan v19, sama dengan
    // syarat baris Interface itu sendiri (`single-device-form.tsx` `routerRotationSupported`); handler sama
    // dengan pintasan `Ctrl+Alt+[`/`Ctrl+Alt+]` di atas.
    interfacePrev: () => rotateInterface('prev'),
    interfaceNext: () => rotateInterface('next'),
    rotationAvailable: activeMode === 'single' && supportsRouterRotation(bridge),
  });

  return (
    <>
      <HeaderSlot>
        <NavControls
          // Fix item 7: `NavControls` memanggil `layout.applyPreset(...)` sendiri (menu Layout); menimpa dengan
          // wrapper di sini agar "Fokus penampil" dari menu itu juga melipat sidebar aplikasi, tanpa mengubah
          // `NavControls` sendiri.
          layout={{ ...layout, applyPreset }}
          range={range}
          onOpenPalette={() => setPaletteOpen(true)}
          onSaveLayout={() => toast.success('Susunan ruang kerja tersimpan.')}
        />
      </HeaderSlot>

      {syncError && bundle ? (
        // `data-app-banner`: ikut dihitung `useWorkbenchHeight` (lihat `use-workbench-height.ts`) agar ruang kerja
        // di bawahnya menyusut, bukan tertindih atau memaksa halaman menggulir.
        <div data-app-banner className="px-2 pt-2">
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
        </div>
      ) : null}

      {pendingBundle !== null && bundle ? (
        <div data-app-banner className="px-2 pt-2">
          <Alert color="info" role="status">
            <AlertTitle>Bundel nomor {pendingBundle} sudah diunduh</AlertTitle>
            <AlertDescription>
              {bundleBlockerOf(bundleStatus) !== null
                ? 'Bundel yang lebih baru sedang diunduh.'
                : modeLocked
                  ? 'Bisa diterapkan setelah inject atau batch selesai.'
                  : 'Terapkan sekarang, atau otomatis dipakai saat aplikasi dibuka kembali.'}
            </AlertDescription>
            <div className="col-start-2 pt-2">
              <Button
                type="button"
                size="sm"
                disabled={modeLocked || bundleBlockerOf(bundleStatus) !== null}
                onClick={() =>
                  void actions.applyBundle().then((applied) => {
                    if (!applied)
                      toast.warning('Bundel belum bisa diterapkan. Coba lagi sebentar lagi.');
                  })
                }
              >
                Terapkan bundel
              </Button>
            </div>
          </Alert>
        </div>
      ) : null}

      <div ref={rangeRef} className="h-full min-h-0 w-full" style={{ height: workbenchHeight }}>
        {!bundle ? (
          <div className="p-4">
            <BundleEmptyState bridge={bridge} status={bundleStatus} onSync={actions.syncBundle} />
          </div>
        ) : (
          <WorkbenchFrame
            layout={layout}
            panelOpenMobile={panelOpenMobile}
            onPanelOpenMobileChange={setPanelOpenMobile}
            controls={controlPanel}
            editor={editor}
            toolbarActions={multiParts?.toolbar}
            bottom={bottomPanel}
            status={statusBar}
            multi={activeMode === 'multi'}
            showWeb={layout.prefs.showWeb}
            editorEmpty={
              <EmptyWorkbench
                onShowWeb={() => layout.setFlag('showWeb', true)}
                onShowBottom={() => layout.setFlag('showBottom', true)}
              />
            }
            editorLeft={editorLeft}
            onDraggingChange={setDragging}
            range={range}
            showPanelButton={showPanelButton}
            onShowPanel={onShowPanel}
            onToggleWeb={onToggleWeb}
            ocr={ocrPanel}
          />
        )}
      </div>

      <BundleSyncDialog status={bundleStatus} network={network.status} quiet={modeLocked} />

      <RouterSyncDialog open={syncOpen} onOpenChange={setSyncOpen} bridge={bridge} />

      {portOpen ? (
        <RouterPortDialog
          bridge={bridge}
          onClose={() => {
            setPortOpen(false);
            routerRotation.reload();
            void router.check();
          }}
        />
      ) : null}

      {setupOpen ? (
        <RouterSetupDialog
          bridge={bridge}
          onClose={() => {
            setSetupOpen(false);
            void router.check();
          }}
          onContinue={() => {
            setSetupOpen(false);
            void router.check();
            setSyncOpen(true);
          }}
        />
      ) : null}

      {routerMode.dialogOpen && routerModeStatus !== null ? (
        <RouterModeDialog
          status={routerModeStatus}
          candidates={routerRotation.candidates}
          read={routerMode.read}
          onSaveCandidates={routerRotation.setCandidates}
          onApply={routerMode.apply}
          onApplied={routerRotation.reload}
          onClose={() => routerMode.setDialogOpen(false)}
        />
      ) : null}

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
          draft={{
            rows: draft.rows,
            replace: draft.replace,
            saveFailed: draft.saveFailed,
            proof: draftProof,
            saved: draft.saved,
          }}
          catalog={catalog.snapshot?.catalog ?? null}
        />
      ) : null}

      {/* Satu dialog untuk kedua mode, agar tak pernah bertumpuk. */}
      <CredentialDialog
        prompt={
          terminal.prompt ?? (activeMode === 'multi' ? multiCredential.prompt : credentialPrompt)
        }
        onSubmit={
          terminal.prompt
            ? (username: string, password: string) => {
                // Sambung ulang hanya berjalan bila panel terminal terpasang.
                showTerminal();
                terminal.submitCredentials(username, password);
              }
            : activeMode === 'multi'
              ? multiCredential.submit
              : actions.submitCredentials
        }
        onCancel={
          terminal.prompt
            ? terminal.dismissCredentials
            : activeMode === 'multi'
              ? multiCredential.dismiss
              : actions.dismissCredentials
        }
      />

      {brandSwitch.dialog}

      <LabelFormatDialog
        open={formatOpen}
        onOpenChange={setFormatOpen}
        brandName={selectedBrandName}
        format={ocrFormat}
        onSave={saveOcrFormat}
      />

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} commands={commands} />
    </>
  );
}
