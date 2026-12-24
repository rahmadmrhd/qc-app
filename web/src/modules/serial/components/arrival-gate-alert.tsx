import { useEffect } from 'react';
import { toast } from 'sonner';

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

/**
 * Hasil gerbang tipe Barang Masuk sebagai toast mengambang (bukan blok inline yang merusak tata letak): muncul saat
 * pesan ada/berganti, hilang saat pesan hilang atau komponen dilepas. Server tetap penegak saat simpan.
 */
export function useArrivalGateToast(message: string | null, id: string) {
  useEffect(() => {
    if (message === null) {
      toast.dismiss(id);
      return;
    }
    toast.error(message, { id, duration: 10_000 });
    return () => {
      toast.dismiss(id);
    };
  }, [message, id]);
}
