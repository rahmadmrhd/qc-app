import type { ClBundleDetailDto, ClDraftDto } from '@shared/contract';
import {
  type ClRouterChange,
  type ClRouterFileRef,
  routerChanges,
} from '@shared/countrylock-bundle';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { bundleQueryOptions, bundlesQueryOptions, clKeys } from '../queries';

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

/** Satu butir pekerjaan router; dipakai dialog terbit dan pratinjau operasi berkas. */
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

/**
 * Perubahan berkas router antara `next` (draf, atau bundel yang diaktifkan ulang) dan bundel bernomor tertinggi, yang
 * disegarkan tiap dialog dibuka. Hanya keterangan: berkasnya dikirim aplikasi desktop, jadi tak pernah menahan
 * penerbitan. `next` `undefined` = isi yang akan terbit belum diketahui.
 */
export function RouterChanges({
  open,
  next,
}: {
  open: boolean;
  next: ClRouterFileRef[] | undefined;
}) {
  const client = useQueryClient();
  useEffect(() => {
    if (open) void client.invalidateQueries({ queryKey: clKeys.bundles });
  }, [open, client]);

  const list = useQuery({ ...bundlesQueryOptions(), enabled: open });
  const latest = list.data?.reduce((max, item) => Math.max(max, item.number), 0);
  const hasLatest = latest !== undefined && latest > 0;
  const detail = useQuery({ ...bundleQueryOptions(latest ?? 0), enabled: open && hasLatest });

  if (list.isError || (hasLatest && detail.isError)) {
    return (
      <p className="text-sm text-muted-foreground">
        Perubahan berkas router tidak dapat ditampilkan karena bundel terbit terakhir gagal dimuat.
      </p>
    );
  }
  if (next === undefined || latest === undefined || (hasLatest && detail.data === undefined)) {
    return null;
  }
  const changes = routerChanges(detail.data ? routerRefsOf(detail.data.files) : null, next);
  if (changes.length === 0) return null;
  return (
    <Alert color="info">
      <AlertDescription>
        <span className="mb-1 block font-medium">
          Berkas router berubah; dikirim aplikasi desktop saat operator menerapkannya ke router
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
  );
}
