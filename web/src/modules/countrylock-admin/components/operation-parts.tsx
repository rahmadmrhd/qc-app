import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ActionButton } from '@/components/action-button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { filesQueryOptions, foldersQueryOptions } from '../queries';

/** Bagian yang sama pada dialog operasi satu sasaran dan dialog operasi massal. */

const OUTDATED_CODES: readonly string[] = ['CONFLICT', 'VALIDATION', 'NOT_FOUND'];

/** Penerapan ditolak karena keadaan sudah lain dari pratinjaunya: pratinjau harus dihitung ulang. */
export function isOutdated(error: unknown): boolean {
  return error instanceof ApiError && OUTDATED_CODES.includes(error.code);
}

/** Isi yang butuh daftar berkas dan folder (pemilih tujuan), beserta keadaan memuat dan gagalnya. */
export function WithDraftLists({
  children,
}: {
  children: (files: readonly ClFileDto[], folders: readonly ClFolderDto[]) => ReactNode;
}) {
  const files = useQuery(filesQueryOptions());
  const folders = useQuery(foldersQueryOptions());
  if (files.data !== undefined && folders.data !== undefined) {
    return children(files.data, folders.data);
  }
  if (!files.isError && !folders.isError) {
    return (
      <p role="status" className="text-muted-foreground">
        Memuat folder…
      </p>
    );
  }
  return (
    <Alert color="destructive">
      <AlertDescription className="flex flex-wrap items-center gap-2">
        Daftar folder tidak dapat dimuat.
        <ActionButton
          action="refresh"
          label="Coba lagi"
          onClick={() => {
            void files.refetch();
            void folders.refetch();
          }}
        />
      </AlertDescription>
    </Alert>
  );
}

/** Bingkai pratinjau: alasan penolakan penerapan, galat menghitung, dan penanda sedang menghitung. */
export function PreviewFrame({
  outdated,
  preview,
  children,
}: {
  outdated: string | null;
  preview: { isError: boolean; error: unknown; isFetching: boolean; refetch: () => unknown };
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-4">
      {outdated === null || preview.isError ? null : (
        <Alert color="warning">
          <AlertDescription>{outdated}</AlertDescription>
        </Alert>
      )}
      {preview.isError ? (
        <Alert color="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {describeError(preview.error)}
            <ActionButton
              action="refresh"
              label="Coba lagi"
              onClick={() => void preview.refetch()}
            />
          </AlertDescription>
        </Alert>
      ) : null}
      {preview.isFetching ? (
        <p role="status" className="text-muted-foreground">
          Menghitung pratinjau…
        </p>
      ) : null}
      {/* Pratinjau lama tidak ditampilkan bila yang baru gagal dihitung, mis. sasarannya sudah tak ada. */}
      {preview.isError ? null : children}
    </div>
  );
}
