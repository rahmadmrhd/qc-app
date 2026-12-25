import type { QcFormDto, QcFormVersionDto } from '@shared/contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Select } from '@/components/select';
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
import { describeError } from '@/lib/api/describe-error';
import { formatStamp } from '@/lib/format-stamp';
import { diffQcFields, type FieldDiff } from '../lib/version-diff';
import { qcFormVersionsQueryOptions, useSaveQcForm } from '../queries';

const KIND: Record<
  FieldDiff['kind'],
  { label: string; color: 'success' | 'destructive' | 'warning' | 'info' }
> = {
  added: { label: 'Ditambah', color: 'success' },
  removed: { label: 'Dihapus', color: 'destructive' },
  changed: { label: 'Diubah', color: 'warning' },
  moved: { label: 'Dipindah', color: 'info' },
};

function DiffList({ from, to }: { from: QcFormVersionDto; to: QcFormVersionDto }) {
  const diff = diffQcFields(from.fields, to.fields);
  if (diff.length === 0) {
    return <p className="text-sm text-muted-foreground">Isian kedua versi ini sama.</p>;
  }
  return (
    <ul aria-label={`Perbedaan v${from.version} ke v${to.version}`} className="space-y-2">
      {diff.map((entry) => (
        <li key={entry.key} className="space-y-1.5 rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="soft" color={KIND[entry.kind].color}>
              {KIND[entry.kind].label}
            </Badge>
            <span className="min-w-0 break-words font-medium">{entry.label}</span>
          </div>
          {entry.changes.map((change) => (
            <dl key={change.name} className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[8rem_1fr]">
              <dt className="text-muted-foreground">{change.name}</dt>
              <dd className="min-w-0 break-words whitespace-pre-line">
                <del className="rounded bg-destructive/10 px-1 text-destructive-text">
                  {change.before || '(kosong)'}
                </del>{' '}
                <ins className="rounded bg-success/10 px-1 text-success-text no-underline">
                  {change.after || '(kosong)'}
                </ins>
              </dd>
            </dl>
          ))}
        </li>
      ))}
    </ul>
  );
}

/**
 * Tab Versi: riwayat isian form, perbandingan dua versi menurut isian, dan "Kembalikan". Mengembalikan = menyimpan isian
 * lama sebagai versi BARU lewat `qcForms.save` (dengan `If-Match`), jadi hasil pengisian lama tidak berubah.
 */
export function QcFormVersionsPanel({ form, canEdit }: { form: QcFormDto; canEdit: boolean }) {
  const query = useInfiniteQuery(qcFormVersionsQueryOptions(form.id));
  const save = useSaveQcForm();
  const versions = query.data?.pages.flatMap((page) => page.versions) ?? [];
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  // Versi form saat "Kembalikan" ditekan ikut dibekukan: suntingan orang lain sesudahnya ditolak server (412).
  const [target, setTarget] = useState<{ version: QcFormVersionDto; updatedAt: string } | null>(
    null,
  );

  if (query.isPending) return <p className="text-sm text-muted-foreground">Memuat versi…</p>;
  if (!query.data) {
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p className="text-destructive-text">{describeError(query.error)}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="primary"
          onClick={() => void query.refetch()}
        >
          Coba lagi
        </Button>
      </div>
    );
  }
  const to = versions.find((version) => version.id === toId) ?? versions[0];
  const from = versions.find((version) => version.id === fromId) ?? versions[1];
  const options = versions.map((version) => ({
    value: version.id,
    label: `v${version.version} · ${formatStamp(version.createdAt)}`,
  }));

  async function restore() {
    if (!target) return;
    try {
      const saved = await save.mutateAsync({
        id: form.id,
        expectedUpdatedAt: target.updatedAt,
        name: form.name,
        description: form.description,
        fields: target.version.fields,
        itemIds: form.items.map((item) => item.id),
      });
      toast.success(`Isian v${target.version.version} dikembalikan sebagai v${saved.version}`);
      setFromId(null);
      setToId(null);
    } catch (error) {
      toast.error(describeError(error));
    }
    setTarget(null);
  }

  return (
    <div className="space-y-6">
      {from && to ? (
        <section aria-label="Bandingkan versi" className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              id="qcf-compare-from"
              label="Dari versi"
              options={options}
              value={from.id}
              onValueChange={setFromId}
            />
            <Select
              id="qcf-compare-to"
              label="Ke versi"
              options={options}
              value={to.id}
              onValueChange={setToId}
            />
          </div>
          <DiffList from={from} to={to} />
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          Baru ada satu versi. Versi berikutnya lahir setiap kali isian form diubah.
        </p>
      )}
      <section aria-label="Daftar versi" className="space-y-2">
        <ul className="divide-y rounded-lg border">
          {versions.map((version) => {
            const current = version.id === form.versionId;
            return (
              <li
                key={version.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-sm"
              >
                <span className="font-medium">v{version.version}</span>
                {current ? (
                  <Badge variant="soft" color="success">
                    Dipakai
                  </Badge>
                ) : null}
                <span className="min-w-0 flex-1 break-words text-muted-foreground">
                  {formatStamp(version.createdAt)} · {version.createdBy} ·{' '}
                  {version.fields.filter((field) => field.type !== 'section').length} isian
                </span>
                {canEdit && !current ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    color="primary"
                    aria-label={`Kembalikan v${version.version}`}
                    onClick={() => setTarget({ version, updatedAt: form.updatedAt })}
                  >
                    Kembalikan
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {query.hasNextPage ? (
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Memuat…' : 'Muat lebih banyak'}
          </Button>
        ) : null}
      </section>
      <AlertDialog open={target !== null} onOpenChange={(open) => !open && setTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Kembalikan ke v{target?.version.version}?</AlertDialogTitle>
            <AlertDialogDescription>
              Isian v{target?.version.version} disimpan sebagai versi baru dan langsung dipakai
              untuk pengisian berikutnya. Nama, deskripsi, Tipe terhubung, dan hasil QC lama tidak
              berubah.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={save.isPending}>Batal</AlertDialogCancel>
            <AlertDialogAction
              disabled={save.isPending}
              onClick={(event) => {
                event.preventDefault();
                void restore();
              }}
            >
              {save.isPending ? 'Mengembalikan…' : 'Kembalikan'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
