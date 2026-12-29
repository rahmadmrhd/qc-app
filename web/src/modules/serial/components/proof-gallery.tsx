import type { SerialProofPhotoDto } from '@shared/contract';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ImageViewer } from '@/components/image-viewer/image-viewer';
import { BusyLabel } from '@/components/spinner';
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
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api/describe-error';
import { formatStamp } from '@/lib/format-stamp';
import { EnsureProofReplace, useProofReplace } from '../lib/proof-replace-context';
import { proofThumbUrl, proofVersionUrl } from '../lib/proof-source';
import { usePendingReplaceIds, useRemoveProof, useRetryProof } from '../queries';
import { ProofReplaceDialog, ProofReplaceStatus } from './proof-replace-dialog';

export interface ProofGalleryProps {
  photos: readonly SerialProofPhotoDto[];
}

/**
 * Kisi foto bukti QC pada kartu riwayat: gambar kecil (foto asli selama menunggu cap, hasil bercap setelah selesai),
 * klik membuka tampilan besar dengan tombol unduh. Foto `failed` menampilkan alasan; foto yang sudah tersimpan tidak
 * dapat dibuang kecuali yang gagal.
 */
export function ProofGallery(props: ProofGalleryProps) {
  return (
    <EnsureProofReplace>
      <ProofGalleryBody {...props} />
    </EnsureProofReplace>
  );
}

function ProofGalleryBody({ photos }: ProofGalleryProps) {
  const [opened, setOpen] = useState<{
    id: string;
    /** Berkas versi lama yang ditampilkan; tiada = versi terbaru. */
    fileId?: string;
  } | null>(null);
  const [discarding, setDiscarding] = useState<SerialProofPhotoDto | null>(null);
  // Foto gagal yang dipilih untuk diganti (dialog terbuka); unggahan dan penggantiannya dipegang hook di komponen ini,
  // jadi tetap berjalan setelah dialog menutup dan dibatalkan bila kartu dilepas (berpindah halaman).
  const [replacing, setReplacing] = useState<SerialProofPhotoDto | null>(null);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const proofReplace = useProofReplace();
  const retry = useRetryProof();
  const remove = useRemoveProof();
  const replacingIds = usePendingReplaceIds();
  const busy = retry.isPending || remove.isPending;

  async function runRetry(photo: SerialProofPhotoDto) {
    try {
      await retry.mutateAsync(photo.id);
      toast.success('Unggah ulang dijalankan');
    } catch (error) {
      toast.error(describeError(error));
    }
  }

  async function runRemove(photo: SerialProofPhotoDto) {
    try {
      await remove.mutateAsync(photo.id);
      toast.success('Foto dibuang');
    } catch (error) {
      toast.error(describeError(error));
    }
  }

  return (
    <>
      <ul aria-label="Foto bukti QC" className="mt-3 flex flex-wrap gap-3">
        {photos.map((photo, index) => {
          const pending = photo.state === 'queued' || photo.state === 'processing';
          const failed = photo.state === 'failed';
          // Penggantian foto ini sedang berjalan: Coba lagi/Unggah ulang/Buang dikunci agar tak berebut dengan `replace`.
          const replaceState = proofReplace.stateOf(photo.id);
          const uploading = replaceState.entry !== null && replaceState.entry.phase !== 'failed';
          const locked = busy || replacingIds.has(photo.id) || uploading;
          return (
            <li key={photo.id} className="w-28 space-y-1">
              <button
                type="button"
                aria-label={`Buka foto bukti ${index + 1}`}
                className="block overflow-hidden rounded-md border focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpen({ id: photo.id })}
              >
                <img
                  // Hasil bercap memakai id yang sama dengan foto asli: ganti kunci saat status berubah agar dimuat ulang.
                  // Penanda perubahan pada URL dan kunci menjaga agar cap yang diperbarui tidak memakai gambar lama dari memori peramban.
                  key={`${photo.id}-${photo.state}-${photo.updatedAt ?? photo.size}`}
                  src={`${proofThumbUrl(photo.id, 'thumb')}#${photo.updatedAt ?? photo.size}`}
                  alt={`Foto bukti ${index + 1}`}
                  loading="lazy"
                  className="aspect-square size-28 object-cover"
                />
              </button>
              {pending ? <p className="text-xs text-muted-foreground">Menunggu cap</p> : null}
              {photo.state === 'done' && photo.error ? (
                <p className="text-xs text-destructive-text">Cap gagal diperbarui: {photo.error}</p>
              ) : null}
              {photo.previous ? (
                <p className="text-xs text-muted-foreground">
                  {photo.previous.length} versi sebelumnya
                </p>
              ) : null}
              {failed ? (
                <div className="space-y-1">
                  <p className="flex items-center gap-1 text-xs font-medium text-destructive-text">
                    <CircleAlert aria-hidden className="size-3.5" />
                    Gagal
                  </p>
                  {photo.error ? (
                    <p className="text-xs text-muted-foreground">{photo.error}</p>
                  ) : null}
                  <ProofReplaceStatus
                    state={replaceState}
                    replacing={replacingIds.has(photo.id)}
                    onCancel={() => proofReplace.cancel(photo.id)}
                  />
                  {photo.canRetry || photo.canManage ? (
                    <div className="flex flex-wrap gap-1">
                      {photo.canRetry ? (
                        <Button
                          type="button"
                          variant="outline"
                          color="primary"
                          size="xs"
                          disabled={locked}
                          onClick={() => void runRetry(photo)}
                        >
                          {retry.isPending && retry.variables === photo.id ? (
                            <BusyLabel>Mencoba…</BusyLabel>
                          ) : (
                            'Coba lagi'
                          )}
                        </Button>
                      ) : null}
                      {photo.canManage ? (
                        <Button
                          type="button"
                          variant="outline"
                          color="primary"
                          size="xs"
                          disabled={locked}
                          onClick={() => {
                            setReplacing(photo);
                            setReplaceOpen(true);
                          }}
                        >
                          Unggah ulang
                        </Button>
                      ) : null}
                      {photo.canManage ? (
                        <Button
                          type="button"
                          variant="ghost"
                          color="primary"
                          size="xs"
                          disabled={locked}
                          onClick={() => setDiscarding(photo)}
                        >
                          Buang
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <ProofReplaceDialog
        open={replaceOpen && replacing !== null}
        onOpenChange={setReplaceOpen}
        onPicked={(files) => {
          if (replacing) proofReplace.start(replacing.id, files);
        }}
      />

      <ImageViewer
        items={photos.map((photo, index) => {
          const fileId = opened?.id === photo.id ? opened.fileId : undefined;
          return {
            key: photo.id,
            title: `Foto bukti ${index + 1}`,
            alt: `Foto bukti ${index + 1} ukuran besar`,
            src: fileId
              ? proofVersionUrl(fileId)
              : `${proofThumbUrl(photo.id)}#${photo.updatedAt ?? photo.size}`,
            downloadUrl: fileId ? proofVersionUrl(fileId) : proofThumbUrl(photo.id),
            filename: fileId
              ? photo.filename.replace(/(\.\w+)$/, `-lama-${fileId.slice(-6)}$1`)
              : photo.filename,
            extra: photo.previous ? (
              <fieldset className="flex flex-wrap gap-2">
                <legend className="sr-only">Versi foto</legend>
                {[undefined, ...photo.previous].map((version) => (
                  <Button
                    key={version?.fileId ?? 'terbaru'}
                    type="button"
                    size="sm"
                    variant={version?.fileId === fileId ? 'solid' : 'outline'}
                    color="primary"
                    aria-pressed={version?.fileId === fileId}
                    onClick={() => setOpen({ id: photo.id, fileId: version?.fileId })}
                  >
                    {version ? `Sampai ${formatStamp(version.replacedAt)}` : 'Terbaru'}
                  </Button>
                ))}
              </fieldset>
            ) : null,
          };
        })}
        activeKey={opened?.id ?? null}
        onActiveKeyChange={(id) => setOpen(id === null ? null : { id })}
        description="Foto bukti QC ukuran besar"
      />

      <AlertDialog open={discarding !== null} onOpenChange={(next) => !next && setDiscarding(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Buang foto ini?</AlertDialogTitle>
            <AlertDialogDescription>
              Foto yang gagal diproses dibuang permanen dan tidak bisa dikembalikan. Pembuangannya
              dicatat di riwayat audit.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              variant="soft"
              color="destructive"
              onClick={() => {
                const photo = discarding;
                setDiscarding(null);
                if (photo) void runRemove(photo);
              }}
            >
              Ya, buang foto
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
