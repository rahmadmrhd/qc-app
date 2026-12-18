import type { ClFirmwareDto } from '@shared/contract';
import { FIRMWARE_CODE_MAX } from '@shared/countrylock-bundle';
import { hasControlChars } from '@shared/text';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { LinkField } from '@/components/link-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeError } from '@/lib/api/describe-error';
import { filesQueryOptions, useSaveFirmware } from '../queries';
import { BrandField } from './brand-field';
import { ScriptDraftDialog } from './script-draft-dialog';

const FORM_ID = 'cl-firmware-form';
const LABEL_MAX = 120;

export interface FirmwareFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Firmware yang diubah; `null` = firmware baru. */
  firmware: ClFirmwareDto | null;
}

/**
 * Form firmware (dialog): Merk (id Merk lewat `BrandField`), kode, label, skrip (berkas role `script` di draf, dipilih
 * lewat `LinkField`; baris "Tambah Skrip" membuat atau mengunggahnya tanpa pindah halaman). Merk dan kode terkunci selama masih dipakai Item (server menolak mengubahnya = CONFLICT). Mengubah firmware
 * mengirim `id` + `expectedUpdatedAt` agar suntingan yang basi ditolak server.
 */
export function FirmwareFormDialog({ open, onOpenChange, firmware }: FirmwareFormDialogProps) {
  const save = useSaveFirmware();
  const files = useQuery({ ...filesQueryOptions(), enabled: open });
  const [brandId, setBrandId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [scriptPath, setScriptPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creatingScript, setCreatingScript] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBrandId(firmware?.brandId ?? null);
    setCode(firmware?.code ?? '');
    setLabel(firmware?.label ?? '');
    setScriptPath(firmware?.scriptPath ?? null);
    setError(null);
    setCreatingScript(false);
  }, [open, firmware]);

  const scriptOptions = useMemo(
    () =>
      (files.data ?? [])
        .filter((file) => !file.removed && file.role === 'script')
        .map((file) => ({ id: file.path, label: file.path }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [files.data],
  );

  const selectedScript =
    scriptPath === null
      ? undefined
      : (files.data ?? []).find(
          (file) => !file.removed && file.role === 'script' && file.path === scriptPath,
        );

  const identityLocked = firmware !== null && firmware.inUseCount > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (brandId === null) {
      setError('Merk wajib dipilih');
      return;
    }
    const trimmedCode = code.trim();
    const trimmedLabel = label.trim();
    // Aturan yang sama dengan server: 1 sampai FIRMWARE_CODE_MAX karakter, spasi boleh, tanpa karakter kontrol.
    if (
      trimmedCode === '' ||
      trimmedCode.length > FIRMWARE_CODE_MAX ||
      hasControlChars(trimmedCode)
    ) {
      setError(`Kode wajib diisi, maksimal ${FIRMWARE_CODE_MAX} karakter, tanpa karakter kontrol`);
      return;
    }
    if (trimmedLabel === '' || hasControlChars(trimmedLabel)) {
      setError('Label wajib diisi dan tanpa karakter kontrol');
      return;
    }
    setError(null);
    save.mutate(
      {
        ...(firmware ? { id: firmware.id, expectedUpdatedAt: firmware.updatedAt } : {}),
        brandId,
        code: trimmedCode,
        label: trimmedLabel,
        scriptPath,
      },
      {
        onSuccess: () => {
          toast.success(firmware ? 'Firmware diperbarui' : 'Firmware ditambahkan');
          onOpenChange(false);
        },
        onError: (failure) => setError(describeError(failure)),
      },
    );
  };

  return (
    <FormDialogShell
      open={open}
      onOpenChange={onOpenChange}
      formId={FORM_ID}
      title={firmware ? `Ubah firmware ${firmware.code}` : 'Tambah firmware'}
      description="Firmware yang terdaftar muncul sebagai pilihan di form Item; perubahan masuk draf dan baru dipakai desktop setelah bundel diterbitkan."
      submitting={save.isPending}
      submitLabel="Simpan"
      autoFocusField={!firmware}
    >
      <form id={FORM_ID} onSubmit={submit} className="space-y-4">
        <BrandField
          id="cl-fw-brand"
          label="Merk"
          required
          disabled={identityLocked}
          value={brandId}
          onChange={setBrandId}
        />
        <div className="space-y-1.5">
          <Label htmlFor="cl-fw-code" required>
            Kode
          </Label>
          <Input
            id="cl-fw-code"
            value={code}
            required
            aria-required="true"
            disabled={identityLocked}
            maxLength={FIRMWARE_CODE_MAX}
            onChange={(event) => setCode(event.target.value)}
          />
          {identityLocked ? (
            <p className="text-xs text-muted-foreground">
              Merk dan kode terkunci selama masih dipakai {firmware?.inUseCount} item.
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cl-fw-label" required>
            Label
          </Label>
          <Input
            id="cl-fw-label"
            value={label}
            required
            aria-required="true"
            maxLength={LABEL_MAX}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <LinkField
          id="cl-fw-script"
          label="Skrip"
          options={scriptOptions}
          value={scriptPath}
          onChange={setScriptPath}
          // Skrip yang baru dibuat belum ada di `options` sampai daftar berkas dimuat ulang.
          labelOf={(path) => path}
          createLabel="Skrip"
          onCreate={() => setCreatingScript(true)}
          localFilter
          loading={files.isPending}
          placeholder="Pilih berkas skrip (boleh dikosongkan)"
        />
        {selectedScript === undefined ? null : (
          <Link
            to="/countrylock/files/$fileId"
            params={{ fileId: selectedScript.id }}
            className="-mt-2 inline-block text-sm underline"
          >
            Buka skrip
          </Link>
        )}
        {error === null ? null : (
          <Alert color="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </form>
      {/* Di luar <form>: event submit dari portal dialog ini tidak boleh menyimpan firmware. */}
      <ScriptDraftDialog
        open={creatingScript}
        onOpenChange={setCreatingScript}
        initialFolder=""
        onSaved={(file) => {
          setScriptPath(file.path);
          setError(null);
        }}
      />
    </FormDialogShell>
  );
}
