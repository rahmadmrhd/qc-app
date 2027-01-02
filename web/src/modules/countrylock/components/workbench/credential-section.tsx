// Bagian "Kredensial" di panel kontrol (Task 5, spek §5.4/§5.10, Task 9 OCR Scan): DAFTAR username+password,
// dengan saklar OCR Scan + baris Format label (jembatan >= 32), pemberitahuan + tombol Ketik manual saat
// login ditolak selama OCR menyala, asal/keadaan baris, garis bawah huruf rawan, dan bacaan asal.

import type { LabelFormat } from '@countrylock/ocr/label-format';
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ActionButton } from '@/components/action-button';
import {
  FormDialog,
  FormDialogContent,
  FormDialogDescription,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTitle,
} from '@/components/form-dialog';
import { ConfirmDeleteDialog } from '@/components/soft-delete/confirm-delete-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { hasControlChars } from '../../lib/safe-text';
import type { CredentialRow } from '../../use-credentials';
import { SimilarPassword } from '../ocr/similar-password';
import { ControlSection } from './control-panel';

export type { CredentialRow };

/** Batas sama dengan skema kontrak jembatan (`MultiCredentialSchema`/`DeviceRequestSchema`, Task 15). */
const USERNAME_MAX = 128;
const PASSWORD_MAX = 256;

/** Badge perangkat per kredensial; selebihnya diringkas "+N". */
const DEVICE_BADGES_MAX = 3;

export interface OcrControlsProps {
  enabled: boolean;
  format: LabelFormat;
  /** Belum ada Merk: format disimpan per Merk, jadi tombol ubah dinonaktifkan. */
  formatDisabled?: boolean;
  onToggle(enabled: boolean): void;
  onEditFormat(): void;
  /** Hanya bila jembatan >= 33 (`OCR_LINK_BRIDGE_VERSION`): pilihan sumber scan. */
  link?: {
    source: 'computer' | 'phone';
    /** Alasan Ponsel nonaktif (belum masuk atau tanpa izin). */
    phoneDisabledReason?: string;
    onSourceChange(source: 'computer' | 'phone'): void;
    /** Baris status sambungan, hanya saat sumber Ponsel. */
    status?: ReactNode;
  };
}

const SOURCES = [
  { id: 'computer', label: 'Kamera komputer' },
  { id: 'phone', label: 'Ponsel' },
] as const;

function SourcePicker({ link }: { link: NonNullable<OcrControlsProps['link']> }) {
  return (
    <div className="space-y-1.5 border-t pt-2">
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="sr-only">Sumber scan</legend>
        <div className="grid grid-cols-2 gap-1 rounded-lg border p-0.5">
          {SOURCES.map((option) => {
            const pressed = link.source === option.id;
            return (
              <Button
                key={option.id}
                type="button"
                size="sm"
                variant={pressed ? 'soft' : 'ghost'}
                color={pressed ? 'primary' : 'secondary'}
                aria-pressed={pressed}
                disabled={option.id === 'phone' && link.phoneDisabledReason !== undefined}
                onClick={() => {
                  if (!pressed) link.onSourceChange(option.id);
                }}
              >
                {option.label}
              </Button>
            );
          })}
        </div>
      </fieldset>
      {link.phoneDisabledReason ? (
        <p className="text-xs text-muted-foreground">{link.phoneDisabledReason}</p>
      ) : null}
      {link.status}
    </div>
  );
}

export interface ManualCredentialNotice {
  message: string;
  onManual(): void;
}

export interface CredentialSectionProps {
  rows: readonly CredentialRow[];
  /** `credentialQueue.supported`: `false` = jembatan lebih lama dari Task 15, daftar/tombol diganti `unsupportedNote`. */
  supported: boolean;
  unsupportedNote?: string;
  /** Hanya disediakan bila jembatan >= 32 (`OCR_BRIDGE_VERSION`). */
  ocr?: OcrControlsProps;
  /** Pemberitahuan saat OCR menyala dan login ditolak (pengganti dialog kredensial otomatis). */
  manualNotice?: ManualCredentialNotice | null;
  onAdd(c: { username: string; password: string }): void;
  onUpdate(id: number, c: { username: string; password: string }): void;
  onRemove(id: number): void;
  onRemoveAll(ids: number[]): void;
  open: boolean;
  onToggle(): void;
}

type DialogState = { kind: 'add' } | { kind: 'edit'; id: number };

function usernameValid(value: string): boolean {
  return value.trim() !== '' && value.length <= USERNAME_MAX && !hasControlChars(value);
}

function passwordValid(value: string): boolean {
  return value.length <= PASSWORD_MAX && !hasControlChars(value);
}

function rowStateBadge(row: CredentialRow): {
  label: string;
  color: 'secondary' | 'info' | 'warning' | 'destructive' | 'success';
} {
  if (row.state === 'trying') {
    if (
      row.altIndex !== undefined &&
      row.altIndex > 0 &&
      row.altTotal !== undefined &&
      row.altTotal > 0
    ) {
      return { label: `Coba huruf mirip ${row.altIndex}/${row.altTotal}`, color: 'warning' };
    }
    return { label: 'Dicoba', color: 'info' };
  }
  if (row.state === 'rejected') return { label: 'Ditolak', color: 'destructive' };
  if (row.state === 'success') return { label: 'Berhasil', color: 'success' };
  return { label: 'Menunggu', color: 'secondary' };
}

/** Terpasang hanya saat dialog terbuka (`key` di pemanggil mengganti instance per sesi buka): isian selalu mulai dari
 *  nilai awal yang diberikan, tak pernah bocor dari sesi sebelumnya. */
function CredentialFields({
  initialUsername,
  initialPassword,
  onCancel,
  onSave,
}: {
  initialUsername: string;
  initialPassword: string;
  onCancel(): void;
  onSave(c: { username: string; password: string }): void;
}) {
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState(initialPassword);
  const valid = usernameValid(username) && passwordValid(password);

  function submit() {
    if (!valid) return;
    onSave({ username, password });
  }

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        submit();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="credential-section-username">Username</Label>
        <Input
          id="credential-section-username"
          autoComplete="off"
          maxLength={USERNAME_MAX}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="credential-section-password">Password</Label>
        <Input
          id="credential-section-password"
          type="text"
          autoComplete="off"
          maxLength={PASSWORD_MAX}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      <FormDialogFooter>
        <ActionButton action="cancel" onClick={onCancel} />
        <Button type="submit" disabled={!valid}>
          Simpan
        </Button>
      </FormDialogFooter>
    </form>
  );
}

export function CredentialSection({
  rows,
  supported,
  unsupportedNote,
  ocr,
  manualNotice,
  onAdd,
  onUpdate,
  onRemove,
  onRemoveAll,
  open,
  onToggle,
}: CredentialSectionProps) {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [clearing, setClearing] = useState(false);
  const editingRow =
    dialog?.kind === 'edit' ? (rows.find((row) => row.id === dialog.id) ?? null) : null;

  return (
    <>
      <ControlSection
        id="control-panel-credentials"
        title="Kredensial"
        open={open}
        onToggle={onToggle}
        badge={
          supported ? (
            <Badge variant="soft" color="secondary">
              {rows.length} antrean
            </Badge>
          ) : undefined
        }
        action={
          supported ? (
            <span className="flex items-center gap-1">
              {rows.length > 0 ? (
                <ActionButton
                  action="delete"
                  compact
                  label="Hapus semua"
                  onClick={() => setClearing(true)}
                />
              ) : null}
              <ActionButton
                action="create"
                compact
                label="Tambah"
                onClick={() => setDialog({ kind: 'add' })}
              />
            </span>
          ) : undefined
        }
      >
        {!supported ? (
          <p className="text-sm text-muted-foreground">
            {unsupportedNote ?? 'Aplikasi perlu diperbarui untuk memakai kolam kredensial ini.'}
          </p>
        ) : (
          <div className="space-y-3">
            {ocr ? (
              <div className="space-y-2 rounded-md border bg-muted/30 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="ocr-scan-switch" className="cursor-pointer text-sm font-medium">
                    OCR Scan
                  </Label>
                  <button
                    id="ocr-scan-switch"
                    type="button"
                    role="switch"
                    aria-checked={ocr.enabled}
                    onClick={() => ocr.onToggle(!ocr.enabled)}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      ocr.enabled ? 'bg-primary' : 'bg-muted-foreground/30'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`pointer-events-none block size-4 rounded-full bg-background shadow-sm transition-transform ${
                        ocr.enabled ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
                {ocr.enabled && ocr.link ? <SourcePicker link={ocr.link} /> : null}
                {ocr.enabled ? (
                  <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">Format label</div>
                      <div className="truncate font-mono text-muted-foreground">
                        {ocr.format.username} / {ocr.format.password}
                      </div>
                      {ocr.formatDisabled ? (
                        <div className="text-muted-foreground">Pilih Merk dulu</div>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      color="secondary"
                      disabled={ocr.formatDisabled}
                      onClick={ocr.onEditFormat}
                    >
                      Ubah format
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {manualNotice ? (
              <Alert color="warning">
                <TriangleAlert aria-hidden />
                <AlertDescription className="space-y-2">
                  <p>{manualNotice.message}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    color="primary"
                    onClick={manualNotice.onManual}
                  >
                    Ketik manual
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}

            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada kredensial.</p>
            ) : (
              <ul className="space-y-2">
                {rows.map((row) => {
                  const status = rowStateBadge(row);
                  const scanned = row.source === 'ocr-computer' || row.source === 'ocr-phone';
                  const sourceLabel =
                    row.source === 'ocr-phone' ? 'OCR ponsel' : scanned ? 'OCR komputer' : 'Manual';
                  const charset =
                    ocr?.format.charset ?? (/[a-z]/.test(row.password) ? 'mixed' : 'upper');
                  const showSuccessSerial =
                    row.state === 'success' &&
                    Boolean(row.serial) &&
                    !row.devices?.some((d) => d.serial === row.serial);
                  return (
                    <li
                      key={row.id}
                      className="flex items-start justify-between gap-2 rounded-md border px-3 py-2"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="truncate font-mono text-sm">
                          {scanned ? (
                            <>
                              {row.username} /{' '}
                              <SimilarPassword password={row.password} charset={charset} />
                            </>
                          ) : (
                            `${row.username} / ${row.password}`
                          )}
                        </div>
                        {row.original ? (
                          <p className="truncate font-mono text-xs text-muted-foreground">
                            Bacaan awal: {row.original}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap gap-1">
                          <Badge variant="soft" color="secondary">
                            {sourceLabel}
                          </Badge>
                          <Badge variant="soft" color={status.color}>
                            {status.label}
                          </Badge>
                          {showSuccessSerial ? (
                            <Badge variant="soft" color="info" className="font-mono">
                              SN {row.serial}
                            </Badge>
                          ) : null}
                          {row.devices?.slice(0, DEVICE_BADGES_MAX).map((device) => (
                            <span key={device.serial} className="flex flex-wrap gap-1">
                              <Badge variant="soft" color="info" className="font-mono">
                                SN {device.serial}
                              </Badge>
                              {device.mac ? (
                                <Badge variant="soft" color="secondary" className="font-mono">
                                  MAC {device.mac}
                                </Badge>
                              ) : null}
                            </span>
                          ))}
                          {row.devices && row.devices.length > DEVICE_BADGES_MAX ? (
                            <Badge variant="soft" color="secondary">
                              +{row.devices.length - DEVICE_BADGES_MAX}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <ActionButton
                          action="edit"
                          compact
                          label={`Ubah ${row.username}`}
                          onClick={() => setDialog({ kind: 'edit', id: row.id })}
                        />
                        <ActionButton
                          action="delete"
                          compact
                          label={`Hapus ${row.username}`}
                          onClick={() => onRemove(row.id)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </ControlSection>

      <ConfirmDeleteDialog
        open={clearing}
        onOpenChange={setClearing}
        count={rows.length}
        subject="kredensial"
        permanent
        consequence="Sandi yang tersimpan di komputer ini untuk kredensial tersebut ikut dihapus."
        onConfirm={() => {
          onRemoveAll(rows.map((row) => row.id));
          setClearing(false);
        }}
      />

      <FormDialog
        open={dialog !== null}
        onOpenChange={(next) => {
          if (!next) setDialog(null);
        }}
      >
        <FormDialogContent autoFocusField={dialog?.kind !== 'edit'}>
          <FormDialogHeader>
            <FormDialogTitle>
              {dialog?.kind === 'edit' ? 'Ubah kredensial' : 'Tambah kredensial'}
            </FormDialogTitle>
            <FormDialogDescription>
              Dicoba setelah kredensial bawaan Merk saat perangkat menolak kredensial sebelumnya.
            </FormDialogDescription>
          </FormDialogHeader>
          {dialog ? (
            <CredentialFields
              key={dialog.kind === 'edit' ? `edit-${dialog.id}` : 'add'}
              initialUsername={editingRow?.username ?? ''}
              initialPassword={editingRow?.password ?? ''}
              onCancel={() => setDialog(null)}
              onSave={(c) => {
                if (dialog.kind === 'edit') onUpdate(dialog.id, c);
                else onAdd(c);
                setDialog(null);
              }}
            />
          ) : null}
        </FormDialogContent>
      </FormDialog>
    </>
  );
}
