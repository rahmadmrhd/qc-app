// Bagian "Kredensial tambahan" di panel kontrol (Task 5, spek §5.4/§5.10): DAFTAR username+password (bukan hanya
// jumlah seperti `MultiCredentialPanel` lama), dengan Tambah/Ubah/Hapus per baris. Sandi tampil APA ADANYA (A4
// dibatalkan 2026-12-07, keputusan pemilik produk langsung): ini kredensial router/perangkat untuk operator
// tepercaya, bukan rahasia akun; dialog "Ubah" menampilkan nilai tersimpan, bukan mulai kosong.

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ActionButton } from '@/components/action-button';
import {
  FormDialog,
  FormDialogContent,
  FormDialogDescription,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTitle,
} from '@/components/form-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { hasControlChars } from '../../lib/safe-text';
import { ControlSection } from './control-panel';

/** Batas sama dengan skema kontrak jembatan (`MultiCredentialSchema`/`DeviceRequestSchema`, Task 15). */
const USERNAME_MAX = 128;
const PASSWORD_MAX = 256;

export interface CredentialRow {
  id: number;
  username: string;
  password: string;
}

export interface CredentialSectionProps {
  rows: readonly CredentialRow[];
  /** `credentialQueue.supported`: `false` = jembatan lebih lama dari Task 15, daftar/tombol diganti `unsupportedNote`. */
  supported: boolean;
  unsupportedNote?: string;
  onAdd(c: { username: string; password: string }): void;
  onUpdate(id: number, c: { username: string; password: string }): void;
  onRemove(id: number): void;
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
  onAdd,
  onUpdate,
  onRemove,
  open,
  onToggle,
}: CredentialSectionProps) {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const editingRow =
    dialog?.kind === 'edit' ? (rows.find((row) => row.id === dialog.id) ?? null) : null;

  return (
    <>
      <ControlSection
        id="control-panel-credentials"
        title="Kredensial tambahan"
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
            <Button
              type="button"
              size="sm"
              variant="ghost"
              color="primary"
              onClick={() => setDialog({ kind: 'add' })}
            >
              <Plus aria-hidden />
              Tambah
            </Button>
          ) : undefined
        }
      >
        {!supported ? (
          <p className="text-sm text-muted-foreground">
            {unsupportedNote ?? 'Aplikasi perlu diperbarui untuk memakai kolam kredensial ini.'}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada kredensial tambahan.</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
              >
                <div className="min-w-0 flex-1 truncate font-mono text-sm">
                  {row.username} / {row.password}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    color="secondary"
                    onClick={() => setDialog({ kind: 'edit', id: row.id })}
                  >
                    <Pencil aria-hidden />
                    Ubah
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    color="destructive"
                    onClick={() => onRemove(row.id)}
                  >
                    <Trash2 aria-hidden />
                    Hapus
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ControlSection>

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
