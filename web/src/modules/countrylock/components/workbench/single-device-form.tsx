// Kartu pilihan perangkat mode Tunggal (kolom kontrol), diekstrak dari `country-lock-page.tsx` (Task 5) TANPA ubah
// perilaku: Merk -> Tipe -> Firmware, BU/Lokasi, status ping, info terbaca, Auto Inject, dan tombol Inject/
// Kredensial/Lihat perangkat. Presentasional murni: semua data dan aksi lewat props, tidak memanggil hook sendiri
// (pemanggil, untuk saat ini `country-lock-page.tsx`, tetap memegang `useCountryLock`/`useInjectTarget`).

import type { DeviceInfo } from '@countrylock/device-info';
import { canInject, type SessionState } from '@countrylock/session-machine';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CatalogItemDto } from '@shared/desktop-catalog';
import { ChevronLeft, ChevronRight, Eye, KeyRound, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { LinkField } from '@/components/link-field';
import { Select } from '@/components/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import type { BundleFirmware, ProfileChoice } from '../../lib/bundle-profile';
import { shiftCandidate } from '../../lib/rotation-nav';
import type { TipeSelection } from '../../use-country-lock';
import type { InjectTarget } from '../../use-inject-target';
import type { UseRouterRotation } from '../../use-router-rotation';
import { RotationCandidatesDialog } from './rotation-candidates-dialog';

/** Pesan banner drift (rotasi interface, fase 6 potongan): satu sumber untuk `half`/`diverged`. */
const DRIFT_MESSAGE: Record<'half' | 'diverged', string> = {
  half: 'Status interface tidak pasti: lebih dari satu kemungkinan interface aktif. Periksa router secara langsung.',
  diverged:
    'Status interface tidak cocok dengan jurnal transaksi rotasi terakhir. Periksa router secara langsung.',
};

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

export interface SingleDeviceFormProps {
  state: SessionState;
  info: DeviceInfo | null;
  profile: ClProfile | null;
  tipe: TipeSelection | null;
  /** Katalog aktif di build ini: Tipe, BU, dan Lokasi ikut ditampilkan (`showTarget` sama dengan ini di halaman asal). */
  showTipe: boolean;
  showTarget: boolean;
  brandChoices: readonly ProfileChoice[];
  brandId: string | null;
  tipeItems: readonly CatalogItemDto[];
  firmwareChoices: readonly BundleFirmware[];
  target: Pick<
    InjectTarget,
    'buId' | 'locationId' | 'buOptions' | 'locationOptions' | 'setBu' | 'setLocation'
  >;
  catalogReady: boolean;
  deviceIp: string;
  missingDeviceIp: boolean;
  /** Jembatan router jump (v15) tersedia: kartu Koneksi sudah memuat status router, chip ping di sini disembunyikan. */
  routerSupported: boolean;
  /** Jembatan v19 (`ROUTER_ROTATION_BRIDGE_VERSION`) tersedia: baris Interface tampil (fase 6 potongan). */
  routerRotationSupported: boolean;
  /** Hasil `useRouterRotation` (dipanggil SEKALI di `useCountryLock`, lihat dok di sana) -- bagian yang dipakai
   *  baris ini saja, bukan seluruh `UseRouterRotation`. */
  routerRotation: Pick<
    UseRouterRotation,
    | 'status'
    | 'interfaces'
    | 'candidates'
    | 'computerPort'
    | 'switchTo'
    | 'setCandidates'
    | 'switching'
  >;
  /** Interface yang sudah tercatat sukses diinject sesi ini (G6, task 8); kosong sampai task 8 memasang isinya. */
  completedInterfaces: ReadonlySet<string>;
  formComplete: boolean;
  /** Nama field yang masih kosong (Merk, Tipe, dst.), untuk pesan "Wajib diisi sebelum inject". */
  missing: readonly string[];
  injectBlocker: string | null;
  /** `false` selama draft Serial Number BELUM termuat: pesan `injectBlocker` ditahan (sama dengan sebelum ekstraksi). */
  draftNotLoading: boolean;
  deviceWebSupported: boolean;
  /** Jembatan bisa memindahkan port ke bridge Merk lain (v21); Merk beda bridge tidak perlu dikunci. */
  brandMoveSupported?: boolean;
  /** Router sedang dibaca untuk ganti Merk. */
  brandChecking?: boolean;
  /** Ganti Merk; dipanggil hanya bila `id` baru DAN berbeda dari `brandId` (guard yang sama dipindahkan dari kartu asli). */
  onSelectBrand(id: string): void;
  onSelectTipe(item: CatalogItemDto | null): void;
  onSelectFirmware(code: string): void;
  onToggleAutoInject(checked: boolean): void;
  onInject(): void;
  onOpenCredentials(): void;
  onViewSingle(): void;
  /**
   * `true` menyembunyikan kotak centang Auto Inject dan tombol Inject dari kartu ini (Task 9: ruang kerja menaruhnya
   * di footer panel kontrol, selalu terlihat, bersama tombol Inject All Multi — lihat `ControlPanelProps.footer`,
   * `workbench/control-panel.tsx`); menghindari dua tombol "Inject" tampil sekaligus. Kredensial dan Lihat perangkat
   * tetap di sini. Bawaan `false` (dipakai juga tes komponen terisolasi `single-device-form.test.tsx`, tak berubah).
   */
  hideInjectRow?: boolean;
}

export function SingleDeviceForm({
  state,
  info,
  profile,
  tipe,
  showTipe,
  showTarget,
  brandChoices,
  brandId,
  tipeItems,
  firmwareChoices,
  target,
  catalogReady,
  deviceIp,
  missingDeviceIp,
  routerSupported,
  routerRotationSupported,
  routerRotation,
  completedInterfaces,
  formComplete,
  missing,
  injectBlocker,
  draftNotLoading,
  deviceWebSupported,
  brandMoveSupported = false,
  brandChecking = false,
  onSelectBrand,
  onSelectTipe,
  onSelectFirmware,
  onToggleAutoInject,
  onInject,
  onOpenCredentials,
  onViewSingle,
  hideInjectRow = false,
}: SingleDeviceFormProps) {
  // Firmware dikunci hanya bila Tipe terpilih punya firmware yang ada di bundel (aplikasi lama).
  const firmwareLocked = tipe?.application.ok === true;
  // Dialog kandidat rotasi (G2, Task 7 Ruling): dipasang hanya saat dibuka, pola sama dengan `CredentialForm`.
  const [candidatesDialogOpen, setCandidatesDialogOpen] = useState(false);
  const currentBridgeName = profile?.modes.single.interfaceBridge ?? '';
  // TANPA chrome Card sendiri (Task 9): satu-satunya pemanggil adalah `ControlPanel.sections.target`, yang sudah
  // memberi judul bagian lewat `ControlSection`; kartu ganda "Perangkat" dua kali dihindari di sini (bukan di sana).
  return (
    <div className="space-y-4">
      {/* Merk sendiri dulu, baru Tipe+Firmware berpasangan (sesuai mockup, "row2"): panel kontrol selebar 300-480px,
          jadi breakpoint `sm:` (berbasis lebar VIEWPORT, bukan lebar panel) selalu aktif dan memaksa 3 kolom
          berdesakan di sini — diperbaiki 2026-12-10 (laporan uji perangkat nyata). */}
      <LinkField
        id="country-lock-brand"
        required
        label="Merk"
        placeholder={brandChoices.length === 0 ? 'Belum ada profil Merk' : 'Pilih merk'}
        value={brandId}
        options={brandChoices.map((choice) => {
          // Sejak jembatan v21 port ikut dipindahkan saat Merk diganti (`use-brand-switch.tsx`), jadi gerbang ini hanya
          // untuk desktop lama. Gerbang K2 (keputusan pemilik 2026-12-13): ganti Merk diblokir HANYA bila Merk kandidat berbeda
          // bridge Mode Tunggal dari Merk AKTIF, DAN rotasi sudah pernah terjadi (`activePort` terisi) -- belum
          // pernah rotasi berarti belum ada bridge yang perlu dilindungi, jadi Merk bebas diganti.
          const blocked =
            !brandMoveSupported &&
            routerRotation.status?.activePort != null &&
            currentBridgeName !== '' &&
            choice.bridge !== currentBridgeName;
          return {
            id: choice.brandId,
            label: choice.name,
            disabled: blocked,
            description: blocked ? 'Port perangkat masih di bridge lain' : undefined,
          };
        })}
        // Mengosongkan field tidak membuang pilihan: Merk hanya diganti, tak dilepas.
        onChange={(id) => {
          if (id !== null && id !== brandId) onSelectBrand(id);
        }}
        localFilter
        disabled={
          state.injecting || routerRotation.switching || brandChecking || brandChoices.length === 0
        }
      />
      <div className={showTipe ? 'grid grid-cols-2 gap-4' : ''}>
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
            onChange={(id) => onSelectTipe(tipeItems.find((item) => item.id === id) ?? null)}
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
          onValueChange={onSelectFirmware}
          disabled={!profile || state.injecting || firmwareLocked}
        />
      </div>
      {showTarget ? (
        <div className="grid grid-cols-2 gap-4">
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
        {/* Dengan jembatan v15, keadaan router ada di bilah status (REST); chip ping hanya untuk jembatan lama,
            supaya satu layar tidak memuat dua status router yang saling bertentangan. */}
        {routerSupported ? null : <StatusBadge label="Router jump" up={state.routerPingable} />}
      </div>

      {/* Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan): pindah port aktif router jump tanpa
          colok-cabut kabel; target `{deviceIp}` TETAP sama terlepas interface mana yang aktif. */}
      {routerRotationSupported ? (
        <div className="space-y-1 border-t pt-3">
          <div className="flex items-center justify-center gap-1">
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="icon"
              aria-label="Interface sebelumnya"
              disabled={routerRotation.switching || routerRotation.candidates.length === 0}
              onClick={() => {
                const target = shiftCandidate(
                  routerRotation.candidates,
                  routerRotation.status?.activePort ?? null,
                  'prev',
                );
                if (target !== null) void routerRotation.switchTo(target);
              }}
            >
              <ChevronLeft />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  color="primary"
                  disabled={routerRotation.switching || routerRotation.candidates.length === 0}
                  className="min-w-24 font-mono"
                >
                  {routerRotation.status?.activePort ?? '-'}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center">
                <p className="px-2 py-1 text-xs text-muted-foreground">Loncat ke interface</p>
                {routerRotation.candidates.map((name) => (
                  <DropdownMenuItem key={name} onSelect={() => void routerRotation.switchTo(name)}>
                    {name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="icon"
              aria-label="Interface berikutnya"
              disabled={routerRotation.switching || routerRotation.candidates.length === 0}
              onClick={() => {
                const target = shiftCandidate(
                  routerRotation.candidates,
                  routerRotation.status?.activePort ?? null,
                  'next',
                );
                if (target !== null) void routerRotation.switchTo(target);
              }}
            >
              <ChevronRight />
            </Button>
            {routerRotation.computerPort !== null ? (
              <Button
                type="button"
                variant="ghost"
                color="primary"
                size="icon"
                aria-label="Kelola kandidat interface"
                disabled={routerRotation.switching}
                onClick={() => setCandidatesDialogOpen(true)}
              >
                <Settings2 />
              </Button>
            ) : null}
          </div>
          <p className="text-center text-xs text-muted-foreground">
            Target {deviceIp || '-'} (tetap) · {info?.model || '-'} ·{' '}
            {state.devicePingable ? 'terhubung' : 'tidak terjangkau'}
          </p>
          {candidatesDialogOpen && routerRotation.computerPort !== null ? (
            <RotationCandidatesDialog
              interfaces={routerRotation.interfaces}
              computerPort={routerRotation.computerPort}
              bridgeName={currentBridgeName}
              savedCandidates={
                routerRotation.candidates.length > 0 ? routerRotation.candidates : null
              }
              onSave={routerRotation.setCandidates}
              onClose={() => setCandidatesDialogOpen(false)}
            />
          ) : null}
          {routerRotation.status?.activePort &&
          completedInterfaces.has(routerRotation.status.activePort) ? (
            <p className="text-center text-xs text-muted-foreground">
              Perangkat di interface ini sudah selesai diinject.
            </p>
          ) : null}
          {routerRotation.status && routerRotation.status.drift !== 'none' ? (
            <p role="status" className="text-center text-sm text-warning-text">
              {DRIFT_MESSAGE[routerRotation.status.drift]}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Perangkat yang sedang terbaca: operator harus melihat serial yang akan di-inject. Salinan saat inject dimulai
          ada di kartu Hasil inject. Rata tanpa kotak bulat (sesuai mockup, lihat catatan item 7 revisi 2026-12-10);
          2 kolom tetap (bukan `sm:grid-cols-4` berbasis viewport) karena panel kontrol selalu sempit (300-480px). */}
      <section aria-label="Perangkat terbaca">
        <dl className="grid grid-cols-2 gap-3 border-t pt-3">
          <InfoItem label="Model" value={info?.model ?? ''} />
          <InfoItem label="Serial" value={state.serial} />
          <InfoItem label="Negara" value={info?.country ?? ''} />
          <InfoItem label="Alamat" value={deviceIp} />
        </dl>
      </section>

      <div className="flex flex-wrap items-center gap-4">
        {!hideInjectRow ? (
          <>
            <div className="flex items-center gap-2">
              <Checkbox
                id="country-lock-auto"
                checked={state.autoInject}
                onCheckedChange={(checked) => onToggleAutoInject(checked === true)}
              />
              <Label htmlFor="country-lock-auto">Auto Inject</Label>
            </div>
            <Button
              type="button"
              onClick={onInject}
              disabled={
                !canInject(state) ||
                !formComplete ||
                injectBlocker !== null ||
                routerRotation.switching
              }
            >
              Inject
            </Button>
          </>
        ) : null}
        <Button
          type="button"
          variant="outline"
          color="primary"
          onClick={onOpenCredentials}
          disabled={!profile}
        >
          <KeyRound />
          Kredensial
        </Button>
        {deviceWebSupported ? (
          <Button
            type="button"
            variant="outline"
            color="primary"
            onClick={onViewSingle}
            disabled={brandId === null || missingDeviceIp || state.injecting}
          >
            <Eye />
            Lihat perangkat
          </Button>
        ) : null}
      </div>
      {injectBlocker !== null && draftNotLoading ? (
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
    </div>
  );
}
