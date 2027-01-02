// Dialog pengaturan Format label OCR per Merk: Username (`{...}` atau nilai tetap), Password (wajib `{...}`),
// dan pilihan Isi password (`Huruf besar dan angka` / `Huruf besar, kecil, dan angka`).

import { type Charset, type LabelFormat, labelFormatProblem } from '@countrylock/ocr/label-format';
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
import { Select, type SelectOption } from '@/components/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const CHARSET_OPTIONS: readonly SelectOption[] = [
  { value: 'upper', label: 'Huruf besar dan angka' },
  { value: 'mixed', label: 'Huruf besar, kecil, dan angka' },
];

export interface LabelFormatDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  brandName?: string;
  /** Ganti keterangan bawaan "Disimpan per Merk di komputer ini.". */
  description?: string;
  format: LabelFormat;
  onSave(format: LabelFormat): void;
}

function LabelFormatFields({
  initial,
  onCancel,
  onSave,
}: {
  initial: LabelFormat;
  onCancel(): void;
  onSave(format: LabelFormat): void;
}) {
  const [username, setUsername] = useState(initial.username);
  const [password, setPassword] = useState(initial.password);
  const [charset, setCharset] = useState<Charset>(initial.charset);

  const current: LabelFormat = { username, password, charset };
  const problem = labelFormatProblem(current);

  function submit() {
    if (problem !== null) return;
    onSave({
      username: username.trim(),
      password: password.trim(),
      charset,
    });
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
        <Label htmlFor="ocr-format-username">Username</Label>
        <Input
          id="ocr-format-username"
          autoComplete="off"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Pakai {'{label1|label2}'} untuk dicari di stiker, atau tulis nilai tetap mis. admin.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ocr-format-password">Password</Label>
        <Input
          id="ocr-format-password"
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Wajib memakai {'{...}'}, misalnya {'{password|pass|pw}'}.
        </p>
      </div>
      <Select
        id="ocr-format-charset"
        label="Isi password"
        options={CHARSET_OPTIONS}
        value={charset}
        onValueChange={(value) => {
          if (value === 'upper' || value === 'mixed') setCharset(value);
        }}
      />
      {problem !== null ? (
        <p role="alert" className="text-xs text-destructive-text">
          {problem}
        </p>
      ) : null}
      <FormDialogFooter>
        <ActionButton action="cancel" onClick={onCancel} />
        <Button type="submit" disabled={problem !== null}>
          Simpan
        </Button>
      </FormDialogFooter>
    </form>
  );
}

export function LabelFormatDialog({
  open,
  onOpenChange,
  brandName,
  description,
  format,
  onSave,
}: LabelFormatDialogProps) {
  const formKey = `${format.username}|${format.password}|${format.charset}`;
  return (
    <FormDialog open={open} onOpenChange={onOpenChange}>
      <FormDialogContent>
        <FormDialogHeader>
          <FormDialogTitle>Format label OCR</FormDialogTitle>
          <FormDialogDescription>
            {description ??
              (brandName
                ? `Disimpan untuk Merk ${brandName} di komputer ini.`
                : 'Disimpan per Merk di komputer ini.')}
          </FormDialogDescription>
        </FormDialogHeader>
        {open ? (
          <LabelFormatFields
            key={formKey}
            initial={format}
            onCancel={() => onOpenChange(false)}
            onSave={(next) => {
              onSave(next);
              onOpenChange(false);
            }}
          />
        ) : null}
      </FormDialogContent>
    </FormDialog>
  );
}
