// Dialog checklist kandidat rotasi interface (G2, fase 6 potongan; spek `2026-12-10-country-lock-router-fase-6-
// design.md` §5.4): operator memilih subset interface yang jadi kandidat rotasi untuk SATU (router, bridge Mode
// Tunggal Merk aktif). Port komputer sendiri (G3) tidak pernah ditawarkan (lihat Ruling Task 7 di ledger: brief
// Step 16 vs tes Step 17 bertentangan, tes yang mengikat); interface yang sudah jadi port BRIDGE LAIN tetap
// tampil tapi nonaktif berlabel "Dipakai bridge lain" (mencentangnya akan ditolak RouterOS saat `addBridgePort`,
// hasilnya `unreachable` yang menyesatkan -- lihat `countrylock/src/router/types.ts` `RouterInterface.bridge`).

import type { RouterInterface } from '@countrylock/bridge-contract';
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
  /** Bridge Mode Tunggal profil AKTIF; interface milik bridge lain dinonaktifkan di checklist. */
  bridgeName: string;
  /** `null` = router baru (belum pernah dikonfirmasi): semua interface SELAIN port komputer tercentang sebagai
   *  usulan awal (spek §5.2, baris 69). Array = kandidat tersimpan sebelumnya, hanya itu yang tercentang. */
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
  // I-1 (review akhir): usulan awal untuk router BARU (savedCandidates === null) tidak boleh mencentang
  // interface yang `usedByOtherBridge` -- checkbox-nya memang `disabled` di bawah, tapi operator tak bisa
  // melepasnya sendiri, dan `onSave` (di bawah) memfilter dari `selected` apa adanya, jadi tanpa ini interface
  // milik bridge lain ikut tersimpan sebagai kandidat lewat usulan awal yang keliru.
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        savedCandidates ??
          offered
            .filter((item) => item.bridge === null || item.bridge === bridgeName)
            .map((item) => item.name),
      ),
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
            return (
              <div key={item.name} className="flex items-center gap-2">
                <Checkbox
                  id={`rotation-candidate-${item.name}`}
                  aria-label={item.name}
                  checked={selected.has(item.name)}
                  disabled={usedByOtherBridge}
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
                {usedByOtherBridge ? (
                  <span className="text-xs text-muted-foreground">Dipakai bridge lain</span>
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
              onSave(offered.filter((item) => selected.has(item.name)).map((item) => item.name));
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
