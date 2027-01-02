/**
 * Bagian "Pemeriksaan tipe" yang sama untuk impor Barang Masuk dan impor Serial Number: kartu + tabel, aksi tipe yang
 * belum ada, dialog "Pilih tipe yang ada", dan konfirmasi "Samakan nama". Data dan pemetaan milik pemanggil.
 */
import { Link2, Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { LinkField, type LinkOption } from '@/components/link-field';
import { MobileCard } from '@/components/mobile/mobile-card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { cn } from '@/lib/utils';

const INITIAL_VISIBLE_MATCHES = 8;

export interface TypeCheckColumn {
  id: string;
  title: string;
  align?: 'right';
}

export interface TypeCheckRow {
  key: string;
  name: string;
  /** Isi kolom tambahan, urut sama dengan `columns`. */
  cells: ReactNode[];
  /** `null` = belum ada di sistem. */
  itemName: string | null;
  badge: ReactNode;
  tone?: 'error' | 'warn' | undefined;
  actions: (fullWidth: boolean) => ReactNode;
  /** Keterangan kartu ponsel. */
  subtitle?: string | undefined;
}

export function TypeCheckCard({
  counts,
  missingLabel,
  children,
}: {
  /** Kosong = belum ada hasil, tanpa lencana. */
  counts?: { match: number; mapped: number; warn: number; missing: number } | undefined;
  missingLabel: string;
  children: ReactNode;
}) {
  return (
    <section aria-label="Pemeriksaan tipe" className="rounded-lg border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <h2 className="text-sm font-semibold">Pemeriksaan tipe</h2>
        {counts ? (
          <>
            <Badge color="success" variant="soft">
              {counts.match} cocok
            </Badge>
            {counts.mapped > 0 ? (
              <Badge color="info" variant="soft">
                {counts.mapped} dipetakan
              </Badge>
            ) : null}
            {counts.warn > 0 ? (
              <Badge color="warning" variant="soft">
                {counts.warn} peringatan
              </Badge>
            ) : null}
            {counts.missing > 0 ? (
              <Badge color="destructive" variant="soft">
                {counts.missing} {missingLabel}
              </Badge>
            ) : null}
          </>
        ) : null}
      </header>
      <div className="space-y-3 p-3">{children}</div>
    </section>
  );
}

export function TypeCheckTable({
  nameTitle,
  columns,
  rows,
  pinned,
  noun,
}: {
  nameTitle: string;
  columns: readonly TypeCheckColumn[];
  /** Sudah diurutkan: yang bermasalah di atas. */
  rows: readonly TypeCheckRow[];
  /** Banyak baris bukan "cocok": selalu tampil. */
  pinned: number;
  /** Kata benda di keterangan "Menampilkan N dari M …". */
  noun: string;
}) {
  const desktop = useIsDesktop();
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? rows : rows.slice(0, Math.max(INITIAL_VISIBLE_MATCHES, pinned));
  const heading = 'border-b px-3 py-2 text-left font-medium';

  return (
    <>
      {desktop ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="bg-muted text-xs text-muted-foreground">
                <th className={heading}>{nameTitle}</th>
                {columns.map((column) => (
                  <th
                    key={column.id}
                    className={cn(heading, column.align === 'right' && 'text-right')}
                  >
                    {column.title}
                  </th>
                ))}
                <th className={heading}>Tipe di sistem</th>
                <th className={heading}>Status</th>
                <th className={heading}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr
                  key={row.key}
                  className={cn(
                    row.tone === 'error' && 'bg-destructive-text/8',
                    row.tone === 'warn' && 'bg-warning-text/8',
                  )}
                >
                  <td className="border-b px-3 py-2 font-medium whitespace-nowrap">{row.name}</td>
                  {columns.map((column, index) => (
                    <td
                      key={column.id}
                      className={cn(
                        'border-b px-3 py-2',
                        column.align === 'right' && 'text-right tabular-nums whitespace-nowrap',
                      )}
                    >
                      {row.cells[index]}
                    </td>
                  ))}
                  <td className="border-b px-3 py-2 whitespace-nowrap">
                    {row.itemName ?? <span className="text-muted-foreground">Tidak ada</span>}
                  </td>
                  <td className="border-b px-3 py-2 whitespace-nowrap">{row.badge}</td>
                  <td className="border-b px-3 py-2">{row.actions(false)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((row) => (
            <MobileCard
              key={row.key}
              title={<span className="font-semibold">{row.name}</span>}
              subtitle={row.subtitle}
              badges={[row.badge]}
              tone={row.tone}
              footer={row.actions(true)}
            />
          ))}
        </ul>
      )}

      {rows.length > visible.length ? (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Menampilkan {visible.length} dari {rows.length} {noun} · yang bermasalah di atas
          </span>
          <Button
            type="button"
            variant="link"
            color="info"
            size="sm"
            onClick={() => setShowAll(true)}
          >
            Tampilkan semua
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** Aksi baris "Belum ada": saran satu klik, "Pilih tipe yang ada", dan "Buat tipe". */
export function MissingTypeActions({
  suggestions,
  onSuggestion,
  onChoose,
  onCreate,
  createDisabled = false,
  createReason,
  disabled,
  fullWidth,
  nameFor,
  extra,
}: {
  suggestions: readonly { itemId: string; name: string }[];
  onSuggestion: (itemId: string, name: string) => void;
  onChoose: () => void;
  /** Kosong = tanpa tombol "Buat tipe". */
  onCreate?: (() => void) | undefined;
  createDisabled?: boolean;
  createReason?: string | undefined;
  disabled: boolean;
  fullWidth: boolean;
  /** Nama baris untuk label tombol (pembaca layar); kosong = label tombol saja. */
  nameFor?: string | undefined;
  extra?: ReactNode;
}) {
  return (
    <div className="space-y-2">
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Saran:</span>
          {suggestions.map((suggestion) => (
            <Button
              key={suggestion.itemId}
              type="button"
              size="sm"
              variant="soft"
              color="info"
              disabled={disabled}
              onClick={() => onSuggestion(suggestion.itemId, suggestion.name)}
            >
              {suggestion.name}
            </Button>
          ))}
        </div>
      ) : null}
      <div
        className={cn('flex flex-wrap items-center gap-1.5', fullWidth && 'flex-col items-stretch')}
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="primary"
          disabled={disabled}
          aria-label={nameFor === undefined ? undefined : `Pilih tipe yang ada untuk ${nameFor}`}
          onClick={onChoose}
        >
          <Link2 className="size-3.5" aria-hidden />
          Pilih tipe yang ada
        </Button>
        {onCreate ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="info"
            disabled={disabled || createDisabled}
            aria-label={nameFor === undefined ? undefined : `Buat tipe ${nameFor}`}
            onClick={onCreate}
          >
            <Plus className="size-3.5" aria-hidden />
            Buat tipe
          </Button>
        ) : null}
        {extra}
      </div>
      {onCreate && createDisabled && createReason ? (
        <p className="text-xs text-muted-foreground">{createReason}</p>
      ) : null}
    </div>
  );
}

/** Dialog "Pilih tipe yang ada". Pemetaan baru terjadi saat "Petakan" ditekan. */
export function MapItemDialog({
  open,
  onOpenChange,
  fieldId,
  noun,
  subject,
  suggestions,
  items,
  loading,
  hasMore,
  search,
  onSearchChange,
  onMap,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fieldId: string;
  /** "SKU" (Barang Masuk) atau "tipe" (Serial Number). */
  noun: string;
  subject: string;
  suggestions: readonly { itemId: string; name: string }[];
  items: readonly LinkOption[];
  loading: boolean;
  hasMore: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onMap: (itemId: string, label: string) => void;
}) {
  const [selected, setSelected] = useState<{ id: string; label: string } | null>(null);

  const options: LinkOption[] = [];
  const seen = new Set<string>();
  if (search.trim() === '') {
    for (const suggestion of suggestions) {
      if (seen.has(suggestion.itemId)) continue;
      seen.add(suggestion.itemId);
      options.push({
        id: suggestion.itemId,
        label: suggestion.name,
        description: 'Saran tipe mirip',
      });
    }
  }
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    options.push(item);
  }

  function reset() {
    setSelected(null);
    onSearchChange('');
  }

  function close() {
    onOpenChange(false);
    reset();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pilih tipe yang ada</DialogTitle>
          <DialogDescription>
            Petakan {noun} <span className="font-mono font-medium text-foreground">{subject}</span>{' '}
            ke tipe yang sudah ada di sistem. Pemetaan berlaku untuk impor ini.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <LinkField
            id={fieldId}
            label="Tipe di sistem"
            required
            placeholder="Cari nama tipe…"
            value={selected?.id ?? null}
            labelOf={(id) => (id === selected?.id ? selected.label : id)}
            onChange={(id) => {
              const label = options.find((option) => option.id === id)?.label;
              setSelected(id === null ? null : { id, label: label ?? id });
            }}
            options={options}
            loading={loading}
            hasMore={hasMore}
            onSearchChange={onSearchChange}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" color="primary" onClick={close}>
            Batal
          </Button>
          <Button
            type="button"
            variant="solid"
            color="primary"
            disabled={!selected}
            onClick={() => {
              if (!selected) return;
              onMap(selected.id, selected.label);
              close();
            }}
          >
            Petakan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RenameTypeDialog({
  open,
  title,
  description,
  busy,
  confirmLabel,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  busy: boolean;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Batal</AlertDialogCancel>
          <Button type="button" variant="solid" color="primary" disabled={busy} onClick={onConfirm}>
            {busy ? 'Menyimpan…' : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Kotak "Sekarang → Menjadi" dan peringatan dampak ganti nama. */
export function RenameNamePreview({ from, to }: { from: string; to: string }) {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border p-2">
          <div className="text-xs text-muted-foreground">Sekarang</div>
          <div className="font-medium">{from}</div>
        </div>
        <div className="rounded-lg border p-2">
          <div className="text-xs text-muted-foreground">Menjadi</div>
          <div className="font-semibold">{to}</div>
        </div>
      </div>
      <Alert color="warning">
        <AlertDescription>
          Nama berubah di seluruh aplikasi: daftar Tipe, catatan Serah Terima, stiker, dan serial
          yang memakai tipe ini.
        </AlertDescription>
      </Alert>
    </>
  );
}
