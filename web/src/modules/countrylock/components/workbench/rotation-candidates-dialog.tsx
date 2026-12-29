// Dialog checklist kandidat rotasi interface (G2, fase 6 potongan; spek `2026-12-10-country-lock-router-fase-6-
// design.md` §5.4): operator memilih subset interface yang jadi kandidat rotasi untuk SATU (router, bridge Mode
// Tunggal Merk aktif). Port komputer sendiri (G3) tidak pernah ditawarkan (lihat Ruling Task 7 di ledger: brief
// Step 16 vs tes Step 17 bertentangan, tes yang mengikat). Aturan port (keputusan pemilik 2026-12-27,
// `countrylock/src/router/port-usage.ts`): port berkonfigurasi sendiri nonaktif beserta alasannya; anggota bridge lain
// boleh dicentang dengan peringatan dan dipindahkan saat dipakai.

import type { RouterInterface } from '@countrylock/bridge-contract';
import { defaultCandidates } from '@countrylock/router/port-usage';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';

export interface RotationCandidatesDialogProps {
  interfaces: readonly RouterInterface[];
  /** Port komputer sendiri (G3) -- dikecualikan seluruhnya dari checklist, tak pernah jadi kandidat. */
  computerPort: string;
  /** Bridge Mode Tunggal profil AKTIF; interface milik bridge lain diberi peringatan. */
  bridgeName: string;
  /** `null` = router baru (belum pernah dikonfirmasi): usulan `defaultCandidates` yang tercentang
   *  (spek §5.2, baris 69). Array = kandidat tersimpan sebelumnya, hanya itu yang tercentang. */
  savedCandidates: string[] | null;
  onSave(selected: string[]): void;
  onClose(): void;
}

export function RotationCandidatesDialog({
  interfaces,
  computerPort,
  bridgeName,
  savedCandidates,
  onSave,
  onClose,
}: RotationCandidatesDialogProps) {
  const offered = interfaces.filter((item) => item.name !== computerPort);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(savedCandidates ?? defaultCandidates(offered, computerPort, bridgeName)),
  );

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Kandidat rotasi interface</DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          {offered.map((item) => {
            const usedByOtherBridge = item.bridge !== null && item.bridge !== bridgeName;
            const blocked = item.blocked !== undefined;
            return (
              <div key={item.name} className="flex items-center gap-2">
                <Checkbox
                  id={`rotation-candidate-${item.name}`}
                  aria-label={item.name}
                  checked={!blocked && selected.has(item.name)}
                  disabled={blocked}
                  onCheckedChange={(checked) => {
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (checked === true) next.add(item.name);
                      else next.delete(item.name);
                      return next;
                    });
                  }}
                />
                <Label htmlFor={`rotation-candidate-${item.name}`}>{item.name}</Label>
                {blocked ? (
                  <span className="text-xs text-muted-foreground">{item.blocked}</span>
                ) : usedByOtherBridge ? (
                  <span className="text-xs text-warning-text">
                    Anggota {item.bridge}, dipindahkan ke {bridgeName} saat dipakai
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" color="primary" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            onClick={() => {
              onSave(
                offered
                  .filter((item) => item.blocked === undefined && selected.has(item.name))
                  .map((item) => item.name),
              );
              onClose();
            }}
          >
            Simpan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
