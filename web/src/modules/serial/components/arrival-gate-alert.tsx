import { Alert, AlertDescription } from '@/components/ui/alert';

/** Pesan pertama gerbang Barang Masuk untuk nomor-nomor satu unit (pair: kedua nomor diperiksa). */
export function firstArrivalMessage(
  messageOf: (serial: string, itemId: string) => string | null,
  serials: readonly string[],
  itemId: string,
): string | null {
  for (const serial of serials) {
    if (serial.trim() === '') continue;
    const message = messageOf(serial, itemId);
    if (message) return message;
  }
  return null;
}

/** Peringatan gerbang tipe Barang Masuk; server tetap penegak saat simpan. */
export function ArrivalGateAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert color="destructive" data-testid="arrival-gate-alert">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
