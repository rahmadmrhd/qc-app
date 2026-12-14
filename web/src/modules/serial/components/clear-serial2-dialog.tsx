import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

export interface ClearSerial2DialogProps {
  open: boolean;
  /** Jumlah baris yang nomor ke-2-nya akan dikosongkan. */
  count: number;
  onConfirm(): void;
  onCancel(): void;
}

/**
 * Konfirmasi saat Item baris diganti dari item berpasangan ke item bernomor satu: nomor ke-2 yang sudah terisi
 * dikosongkan (keputusan pemilik 2026-12-14). Batal = pergantian Item dibatalkan.
 */
export function ClearSerial2Dialog({ open, count, onConfirm, onCancel }: ClearSerial2DialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Kosongkan SN 2 pada {count} baris?</AlertDialogTitle>
          <AlertDialogDescription>
            Item yang dipilih bernomor satu, jadi SN 2 yang sudah terisi pada {count} baris
            dikosongkan. Batalkan untuk tetap memakai item lama.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button type="button" variant="outline" color="primary" onClick={onCancel}>
            Batal
          </Button>
          <Button type="button" variant="soft" color="warning" onClick={onConfirm}>
            Kosongkan
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
