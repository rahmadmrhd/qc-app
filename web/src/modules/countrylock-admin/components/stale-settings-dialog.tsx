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

/** Simpan `settings.json` ditolak karena orang lain menyimpan lebih dulu: isian dibuang hanya atas permintaan. */
export function StaleSettingsDialog({
  open,
  onOpenChange,
  onReload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReload: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Pengaturan diubah orang lain</AlertDialogTitle>
          <AlertDialogDescription>
            Orang lain menyimpan pengaturan baru sejak Anda membuka form ini, jadi isian Anda belum
            disimpan. Isian tetap ada sampai Anda memuat ulang; muat ulang membuangnya dan
            menampilkan versi terbaru.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Tetap di sini</AlertDialogCancel>
          <AlertDialogAction color="destructive" onClick={onReload}>
            Muat ulang (buang suntingan saya)
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
