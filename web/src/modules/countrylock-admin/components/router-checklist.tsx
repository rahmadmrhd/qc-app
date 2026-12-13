import type { ClBundleDetailDto, ClDraftDto } from '@shared/contract';
import {
  type ClRouterChange,
  type ClRouterFileRef,
  routerChanges,
} from '@shared/countrylock-bundle';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { ActionButton } from '@/components/action-button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { bundleQueryOptions, bundlesQueryOptions, clKeys } from '../queries';

const SAFE_ORDER =
  'Urutan aman: salin dulu ke tempat baru di router (yang lama dibiarkan), terbitkan, lalu hapus yang lama setelah semua komputer memakai bundel baru.';

type AnyBundleFile = ClDraftDto['files'][number] | ClBundleDetailDto['files'][number];

/** Berkas router sebuah draf atau rincian bundel, dalam bentuk yang dibandingkan `routerChanges`. */
export function routerRefsOf(files: readonly AnyBundleFile[]): ClRouterFileRef[] {
  return files
    .filter((file) => file.role === 'router')
    .map((file) => ({
      fileId: ('id' in file ? file.id : file.fileId) ?? '',
      path: file.path,
      sha256: file.sha256,
    }));
}

/** Satu butir pekerjaan router; dipakai daftar kerja terbit dan pratinjau operasi berkas. */
export function routerChangeText(change: ClRouterChange): string {
  switch (change.kind) {
    case 'added':
      return `Ditambah: /temp/${change.path}`;
    case 'moved':
      return `Pindah/ganti nama: /temp/${change.from} → /temp/${change.path}`;
    case 'replaced':
      return `Isi diganti: /temp/${change.path}`;
    case 'removed':
      return `Dihapus: /temp/${change.path}`;
  }
}

/** Daftar pekerjaan manual di router jump beserta centang konfirmasinya; tanpa perubahan tidak menampilkan apa pun. */
export function RouterChecklist({
  changes,
  checked,
  onCheckedChange,
}: {
  changes: ClRouterChange[];
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  if (changes.length === 0) return null;
  return (
    <div className="space-y-2">
      <Alert color="warning">
        <AlertDescription>
          <span className="mb-1 block font-medium">
            Berkas router berubah; susun manual di router
          </span>
          <ul className="list-disc space-y-1 pl-5">
            {changes.map((change) => (
              <li key={`${change.kind}:${change.path}`} className="break-all">
                {routerChangeText(change)}
              </li>
            ))}
          </ul>
        </AlertDescription>
      </Alert>
      <p className="text-sm text-muted-foreground">{SAFE_ORDER}</p>
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(next) => onCheckedChange(next === true)}
        />
        <Label htmlFor={id}>Sudah saya siapkan di router</Label>
      </div>
    </div>
  );
}

/**
 * Daftar kerja router untuk menerbitkan `next` (draf, atau bundel yang diaktifkan ulang) dibanding bundel bernomor
 * tertinggi, yang disegarkan tiap dialog dibuka. `allows` = penerbitan boleh dikirim: pembandingnya segar dan, bila ada
 * perubahan, sudah dicentang. Centang melekat pada isi yang dibandingkan: isi berubah berarti harus dicentang lagi.
 * `next` `undefined` = isi yang akan terbit belum diketahui.
 */
export function useRouterChecklist(open: boolean, next: ClRouterFileRef[] | undefined) {
  const client = useQueryClient();
  const [confirmed, setConfirmed] = useState('');
  useEffect(() => {
    if (!open) return;
    setConfirmed('');
    void client.invalidateQueries({ queryKey: clKeys.bundles });
  }, [open, client]);

  const list = useQuery({ ...bundlesQueryOptions(), enabled: open });
  const latest = list.data?.reduce((max, item) => Math.max(max, item.number), 0);
  const hasLatest = latest !== undefined && latest > 0;
  const detail = useQuery({ ...bundleQueryOptions(latest ?? 0), enabled: open && hasLatest });

  /** `undefined` = belum diketahui; `null` = belum ada bundel. */
  const previous =
    latest === undefined
      ? undefined
      : !hasLatest
        ? null
        : detail.data === undefined
          ? undefined
          : routerRefsOf(detail.data.files);
  const failed = list.isError || (hasLatest && detail.isError);
  const fetching = list.isFetching || (hasLatest && detail.isFetching);
  const known = previous !== undefined && next !== undefined;
  const changes = known ? routerChanges(previous, next) : [];
  const signature = known ? JSON.stringify([latest, next]) : '';
  const checked = signature !== '' && confirmed === signature;

  return {
    changes,
    checked,
    setChecked: (value: boolean) => setConfirmed(value ? signature : ''),
    allows: known && !failed && !fetching && (changes.length === 0 || checked),
    failed,
    retry: () => {
      void list.refetch();
      if (hasLatest) void detail.refetch();
    },
  };
}

/** Isi dialog: daftar kerja router, atau galat memuat pembandingnya dengan "Coba lagi". */
export function RouterChecklistSection({
  state,
}: {
  state: ReturnType<typeof useRouterChecklist>;
}) {
  if (state.failed) {
    return (
      <Alert color="destructive">
        <AlertDescription className="flex flex-wrap items-center gap-2">
          Bundel terbit terakhir tidak dapat dimuat, jadi perubahan berkas router belum bisa
          diperiksa.
          <ActionButton action="refresh" label="Coba lagi" onClick={state.retry} />
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <RouterChecklist
      changes={state.changes}
      checked={state.checked}
      onCheckedChange={state.setChecked}
    />
  );
}
