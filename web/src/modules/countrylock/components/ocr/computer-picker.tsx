// Belum terhubung (spek §3.2): komputer online milik akun ini, dan scan QR untuk komputer akun lain.

import { useQuery } from '@tanstack/react-query';
import { Monitor, QrCode } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { PhoneTarget } from '../../use-phone-link';

export function ComputerPicker({
  onPick,
  onScanQr,
}: {
  onPick(target: PhoneTarget): void;
  onScanQr(): void;
}) {
  const computers = useQuery({
    queryKey: ['ocr-link', 'computers'],
    queryFn: () => api('ocrLink.computers', null),
    refetchInterval: 5_000,
    staleTime: 0,
    // `linkId` lama dari cache ditolak sesudah "Putuskan".
    gcTime: 0,
  });
  const list = computers.data ?? [];

  return (
    <div className="space-y-3">
      {list.length > 0 ? (
        <ul aria-label="Komputer online" className="space-y-2">
          {list.map((computer) => (
            <li key={computer.computerId}>
              <Button
                type="button"
                variant="outline"
                color="secondary"
                className="h-auto w-full justify-start py-3"
                onClick={() =>
                  onPick({
                    computerId: computer.computerId,
                    name: computer.name,
                    linkId: computer.linkId,
                  })
                }
              >
                <Monitor aria-hidden />
                <span className="min-w-0 flex-1 truncate text-left">{computer.name}</span>
                {computer.phoneConnected ? (
                  <Badge variant="soft" color="warning">
                    Dipakai ponsel lain
                  </Badge>
                ) : null}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {computers.isError
            ? 'Daftar komputer gagal dimuat. Cek koneksi.'
            : computers.isPending
              ? 'Mencari komputer...'
              : 'Belum ada komputer online. Di komputer, buka Country Lock, masuk, lalu nyalakan OCR Scan.'}
        </p>
      )}
      <Button type="button" onClick={onScanQr}>
        <QrCode aria-hidden />
        Scan QR di layar komputer
      </Button>
    </div>
  );
}
