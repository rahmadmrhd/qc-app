import { useEffect, useRef, useState } from 'react';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AUTO_INJECT_WARNING } from '../lib/auto-inject';
import {
  loadMultiPrefs,
  MULTI_CONCURRENCY_MAX,
  MULTI_CONCURRENCY_MIN,
  parseConcurrency,
  saveMultiPrefs,
} from '../lib/multi-prefs';
import type { TipeSelection } from '../use-country-lock';
import type { PendingTarget } from '../use-inject-target';
import type { UseMulti } from '../use-multi';

/** Isian batch: milik form target yang sama dengan mode Tunggal (satu Tipe per batch, keputusan pemilik 2026-11-19). */
export interface MultiBatchForm {
  brandId: string | null;
  tipe: Pick<TipeSelection, 'id' | 'name'> | null;
  firmwareCode: string | null;
  target: PendingTarget;
  /** Semua field wajib terisi (keputusan pemilik 2026-11-18). */
  complete: boolean;
}

/** Footer panel kontrol mode Multi: Concurrent, Auto Inject, dan Mulai/Hentikan. */
export function MultiStartControls({
  multi,
  form,
  startHeld,
}: {
  multi: UseMulti;
  form: MultiBatchForm;
  /** Bundel sedang diunduh, jaringan komputer, atau mode router belum sesuai: batch baru tak dapat dimulai (Hentikan tetap bisa). */
  startHeld: boolean;
}) {
  const running = multi.snapshot?.running === true;
  const { actions } = multi;
  const [prefs] = useState(loadMultiPrefs);
  const [concurrencyText, setConcurrencyText] = useState(String(prefs.concurrency));
  const [localAuto, setLocalAuto] = useState(false);
  const [confirmAuto, setConfirmAuto] = useState(false);

  // Dimatikan mesin (mis. akun berganti): pilihan lokal ikut mati agar Mulai berikutnya tak menyalakannya lagi.
  const engineOff = running && multi.snapshot?.autoInject === false;
  useEffect(() => {
    if (engineOff) setLocalAuto(false);
  }, [engineOff]);

  const concurrency = parseConcurrency(concurrencyText);
  const autoInject = running ? multi.snapshot?.autoInject === true : localAuto;

  // Ingat nilai sah terakhir (nilai tak sah tidak menimpa ingatan).
  const lastPrefs = useRef(prefs);
  useEffect(() => {
    const next = {
      concurrency: concurrency ?? lastPrefs.current.concurrency,
    };
    lastPrefs.current = next;
    saveMultiPrefs(next);
  }, [concurrency]);

  // Muat ulang jendela di tengah batch: tampilkan Concurrent yang sebenarnya dipakai mesin (sekali, agar ketikan tak ditimpa).
  const syncedRef = useRef(false);
  const liveConcurrency = multi.snapshot?.running === true ? multi.snapshot.concurrency : null;
  useEffect(() => {
    if (liveConcurrency === null || syncedRef.current) return;
    syncedRef.current = true;
    setConcurrencyText(String(liveConcurrency));
  }, [liveConcurrency]);

  const canStart = !startHeld && form.complete && concurrency !== null;

  function start() {
    const { brandId, tipe, firmwareCode, target } = form;
    if (!canStart || concurrency === null || !brandId || !tipe || !firmwareCode) return;
    void multi.start({
      // Merk profil ikut dikirim agar proses utama memakai profil yang sama (satu driver dapat dipakai beberapa Merk).
      brandId,
      firmwareCode,
      concurrency,
      autoInject: localAuto,
      target: {
        itemId: tipe.id,
        itemLabel: tipe.name,
        buId: target.buId ?? '',
        buLabel: target.buLabel ?? '',
        locationId: target.locationId ?? '',
        locationLabel: target.locationLabel ?? '',
      },
    });
  }

  function changeConcurrency(text: string) {
    setConcurrencyText(text);
    const n = parseConcurrency(text);
    if (running && n !== null) actions.setConcurrency(n);
  }

  function changeAuto(on: boolean) {
    setLocalAuto(on);
    if (running) actions.setAutoInject(on);
  }

  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        <Label htmlFor="multi-concurrency">Concurrent</Label>
        <Input
          id="multi-concurrency"
          type="number"
          inputMode="numeric"
          min={MULTI_CONCURRENCY_MIN}
          max={MULTI_CONCURRENCY_MAX}
          value={concurrencyText}
          aria-invalid={concurrency === null}
          onChange={(event) => changeConcurrency(event.target.value)}
        />
        {concurrency === null ? (
          <p className="text-xs text-destructive-text">
            Concurrent harus {MULTI_CONCURRENCY_MIN} sampai {MULTI_CONCURRENCY_MAX}.
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Checkbox
            id="multi-auto"
            checked={autoInject}
            onCheckedChange={(checked) => {
              // Konfirmasi hanya saat dinyalakan; mematikan tanpa konfirmasi (sama dengan mode tunggal).
              if (checked === true) setConfirmAuto(true);
              else changeAuto(false);
            }}
          />
          <Label htmlFor="multi-auto">Auto Inject</Label>
        </div>
        {running ? (
          <Button
            type="button"
            variant="soft"
            color="destructive"
            onClick={() => void multi.stop()}
          >
            Hentikan
          </Button>
        ) : (
          <Button type="button" onClick={start} disabled={!canStart}>
            Mulai
          </Button>
        )}
      </div>
      <AlertDialog open={confirmAuto} onOpenChange={setConfirmAuto}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Nyalakan Auto Inject?</AlertDialogTitle>
            <AlertDialogDescription>{AUTO_INJECT_WARNING}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => changeAuto(true)}>Lanjut</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
