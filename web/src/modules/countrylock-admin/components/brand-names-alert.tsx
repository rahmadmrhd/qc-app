import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

/** Nama Merk gagal dimuat: tanpa nama, profil tak dapat dihapus atau disimpan, jadi harus ada jalan keluar. */
export function BrandNamesAlert({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert color="destructive">
      <AlertDescription>Nama Merk gagal dimuat.</AlertDescription>
      <div className="col-start-2 pt-2">
        <Button type="button" size="sm" variant="outline" color="primary" onClick={onRetry}>
          Coba lagi
        </Button>
      </div>
    </Alert>
  );
}
