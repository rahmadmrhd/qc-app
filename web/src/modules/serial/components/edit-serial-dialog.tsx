import type { SerialDto, SerialEditable } from '@shared/contract';
import { isIsoDate, normalizeSerial, serialProblem } from '@shared/serials';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FieldError } from '@/components/field-error';
import { LinkField, type LinkOption } from '@/components/link-field';
import { BusyLabel } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { withSubmitToast } from '@/lib/submit-toast';
import { isStaleSaveError, STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { todayWib } from '../lib/locations';
import {
  serialDetailQueryOptions,
  serialItemOptionsQueryOptions,
  serialItemsByIdQueryOptions,
  useUpdateSerial,
} from '../queries';
import { PairSerialField } from './pair-serial-field';
import { SerialLocationField } from './serial-location-field';
import { SerialNoteField } from './serial-note-field';

export interface EditSerialDialogProps {
  serial: SerialDto;
  onClose: () => void;
}

type FieldErrors = Partial<Record<keyof SerialEditable, string>>;

/** Penanda bidang yang juga diubah orang lain: simpan akan menimpa nilai server itu. */
function ConflictNote({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <p className="text-xs text-warning-text">
      Orang lain sudah mengubahnya jadi: {text}. Kalau disimpan, perubahan itu tertimpa.
    </p>
  );
}

/**
 * Ubah data serial (serial, item, tanggal uji, sample, catatan, lokasi). BU, status, dan stiker tidak dapat diubah di
 * sini. Server membandingkan dengan data sekarang: hanya bidang yang berbeda yang tercatat sebagai perubahan.
 */
export function EditSerialDialog({ serial, onClose }: EditSerialDialogProps) {
  const queryClient = useQueryClient();
  const update = useUpdateSerial();
  // Data dasar pembanding: nilai server saat dialog dibuka, diperbarui bila server memberi versi lebih baru (412).
  const [base, setBase] = useState(serial);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<FieldErrors>({});
  const [serialText, setSerialText] = useState(serial.serial);
  const [serial2Text, setSerial2Text] = useState(serial.serial2 ?? '');
  const [item, setItem] = useState<{ id: string; label: string; serialCount?: 1 | 2 }>({
    id: serial.itemId,
    label: serial.itemLabel,
  });
  const [testDate, setTestDate] = useState(serial.testDate);
  const [sample, setSample] = useState(serial.sample);
  const [note, setNote] = useState(serial.note);
  const [location, setLocation] = useState({ id: serial.locationId, label: serial.locationName });
  const [itemTerm, setItemTerm] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  const { data, isFetching } = useQuery(serialItemOptionsQueryOptions(itemTerm.trim()));
  // Jumlah nomor per unit item saat ini (item awal dibaca per id; item yang baru dipilih membawanya dari daftar).
  const { data: currentItemData } = useQuery(serialItemsByIdQueryOptions([serial.itemId]));
  // BU serial tidak lagi terikat BU item (spek Catat wajib foto butir N): semua item yang terlihat boleh dipilih.
  const itemOptions: LinkOption[] = (data?.items ?? []).map((option) => ({
    id: option.id,
    label: option.label,
  }));

  // Selama dalam pengiriman atau di servis, lokasi hanya berubah lewat Kirim/Terima (server menolak ubah lokasi).
  const locationLocked = base.custody !== 'qc';
  const normalized = normalizeSerial(serialText);
  const serialInvalid = serialProblem(normalized) !== null;
  // Nomor ke-2: tampil bila item berpasangan ATAU unit sudah punya nomor ke-2 (unit lama dari item yang baru ditandai
  // pair boleh tetap satu nomor dan dilengkapi di sini; yang sudah terisi tak bisa dikosongkan lagi).
  const baseSerial2 = base.serial2 ?? '';
  const itemSerialCount =
    item.serialCount ?? currentItemData?.items.find((option) => option.id === item.id)?.serialCount;
  const showPair = itemSerialCount === 2 || baseSerial2 !== '';
  const normalized2 = showPair ? normalizeSerial(serial2Text) : baseSerial2;
  const serial2Invalid = normalized2 !== '' && serialProblem(normalized2) !== null;
  // Catatan yang tak disentuh dikirim apa adanya (tanpa pangkas diam-diam): hanya suntingan pengguna yang dipangkas.
  const noteOut = note === base.note ? base.note : note.trim();
  const changed =
    normalized !== base.serial ||
    normalized2 !== baseSerial2 ||
    item.id !== base.itemId ||
    testDate !== base.testDate ||
    sample !== base.sample ||
    noteOut !== base.note ||
    location.id !== base.locationId;
  const today = todayWib();
  const valid =
    !serialInvalid &&
    !serial2Invalid &&
    normalized2 !== normalized &&
    isIsoDate(testDate) &&
    testDate <= today &&
    item.id !== '' &&
    location.id !== '';

  /**
   * Versi usang (412): muat data terbaru dan ganti HANYA bidang yang belum diubah pengguna; bidang yang sudah diubah
   * dipertahankan. Dengan begitu simpan ulang tidak mengembalikan perubahan orang lain ke nilai lama.
   */
  async function rebase() {
    try {
      const fresh = (
        await queryClient.fetchQuery({ ...serialDetailQueryOptions(serial.id), staleTime: 0 })
      ).serial;
      const mine = {
        serial: normalizeSerial(serialText),
        serial2: normalized2,
        itemId: item.id,
        testDate,
        sample,
        note: noteOut,
        locationId: location.id,
      };
      const theirs = {
        serial: fresh.serial,
        serial2: fresh.serial2 ?? '',
        itemId: fresh.itemId,
        testDate: fresh.testDate,
        sample: fresh.sample,
        note: fresh.note,
        locationId: fresh.locationId,
      };
      const before = {
        serial: base.serial,
        serial2: baseSerial2,
        itemId: base.itemId,
        testDate: base.testDate,
        sample: base.sample,
        note: base.note,
        locationId: base.locationId,
      };
      const next: FieldErrors = {};
      const show: Record<keyof SerialEditable, string> = {
        serial: fresh.serial,
        serial2: fresh.serial2 ?? '',
        itemId: fresh.itemLabel,
        testDate: fresh.testDate,
        sample: fresh.sample ? 'Sample' : 'Bukan sample',
        note: fresh.note === '' ? '(kosong)' : fresh.note,
        locationId: fresh.locationName,
      };
      for (const field of Object.keys(mine) as (keyof typeof mine)[]) {
        if (mine[field] === before[field]) continue; // belum diubah pengguna: diganti nilai server di bawah
        if (theirs[field] !== before[field] && theirs[field] !== mine[field]) {
          next[field] = show[field];
        }
      }
      if (mine.serial === before.serial) setSerialText(fresh.serial);
      if (mine.serial2 === before.serial2) setSerial2Text(fresh.serial2 ?? '');
      if (mine.itemId === before.itemId) setItem({ id: fresh.itemId, label: fresh.itemLabel });
      if (mine.testDate === before.testDate) setTestDate(fresh.testDate);
      if (mine.sample === before.sample) setSample(fresh.sample);
      if (mine.note === before.note) setNote(fresh.note);
      if (mine.locationId === before.locationId) {
        setLocation({ id: fresh.locationId, label: fresh.locationName });
      }
      setConflicts(next);
      setBase(fresh);
      setNotice(
        `${STALE_SAVE_MESSAGE}. Field yang belum Anda ubah sudah diperbarui ke data terbaru. Cek dulu, lalu simpan lagi.`,
      );
    } catch (loadError) {
      setError(describeError(loadError));
    }
  }

  async function submit() {
    setError(null);
    setNotice(null);
    setConflicts({});
    setFieldErrors({});
    try {
      await withSubmitToast(
        'serial-edit-submit',
        () =>
          update.mutateAsync({
            id: serial.id,
            expectedUpdatedAt: base.updatedAt,
            serial: normalized,
            ...(showPair ? { serial2: normalized2 } : {}),
            itemId: item.id,
            testDate,
            sample,
            note: noteOut,
            locationId: location.id,
          }),
        {
          loading: 'Menyimpan perubahan serial...',
          success: 'Serial Number diperbarui',
          errorToast: false,
        },
      );
      onClose();
    } catch (caught) {
      if (isStaleSaveError(caught)) {
        await rebase();
        return;
      }
      if (caught instanceof ApiError && caught.fields) {
        const next: FieldErrors = {};
        for (const key of [
          'serial',
          'serial2',
          'itemId',
          'testDate',
          'sample',
          'note',
          'locationId',
        ] as const) {
          const message = caught.fields[key];
          if (message) next[key] = message;
        }
        if (Object.keys(next).length > 0) {
          setFieldErrors(next);
          return;
        }
      }
      setError(describeError(caught));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="full-on-phone">
        <DialogHeader>
          <DialogTitle>Ubah data serial</DialogTitle>
          <DialogDescription>
            Perubahan dicatat di riwayat. Business Unit, status, dan stiker tidak bisa diubah di
            sini; stok stiker tidak terpengaruh.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            {showPair ? (
              <>
                <Label required>Serial</Label>
                <PairSerialField
                  label="Serial"
                  serial={serialText}
                  serial2={serial2Text}
                  onChange={(next) => {
                    if (baseSerial2 !== '' && normalizeSerial(next.serial2) === '') {
                      return 'Nomor ke-2 tidak bisa dikosongkan';
                    }
                    setSerialText(next.serial);
                    setSerial2Text(next.serial2);
                    return null;
                  }}
                />
                {baseSerial2 === '' && normalized2 === '' ? (
                  <p className="text-xs text-warning-text">
                    Item ini berpasangan: serial ke-2 belum diisi.
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <Label htmlFor="edit-serial" required>
                  Serial
                </Label>
                <Input
                  id="edit-serial"
                  aria-required="true"
                  className="font-mono"
                  value={serialText}
                  aria-invalid={serialInvalid || fieldErrors.serial ? true : undefined}
                  onChange={(event) => setSerialText(event.target.value)}
                />
              </>
            )}
            <FieldError errors={[fieldErrors.serial, fieldErrors.serial2]} />
            <ConflictNote text={conflicts.serial} />
            <ConflictNote text={conflicts.serial2} />
          </div>
          <LinkField
            id="edit-item"
            required
            label="Item"
            placeholder="Cari merk atau tipe item…"
            value={item.id === '' ? null : item.id}
            labelOf={(id) => (id === item.id ? item.label : id)}
            options={itemOptions}
            loading={isFetching && data === undefined}
            hasMore={data?.nextCursor != null}
            onSearchChange={setItemTerm}
            searchDebounceMs={200}
            onChange={(id) => {
              const picked = data?.items.find((o) => o.id === id);
              setItem({
                id: id ?? '',
                label: picked?.label ?? '',
                ...(picked?.serialCount === undefined ? {} : { serialCount: picked.serialCount }),
              });
            }}
            error={fieldErrors.itemId}
          />
          <ConflictNote text={conflicts.itemId} />
          <div className="space-y-1.5">
            <Label htmlFor="edit-date" required>
              Tanggal uji
            </Label>
            <Input
              id="edit-date"
              aria-required="true"
              type="date"
              max={today}
              value={testDate}
              onChange={(event) => setTestDate(event.target.value)}
            />
            <FieldError errors={[fieldErrors.testDate]} />
            <ConflictNote text={conflicts.testDate} />
          </div>
          <SerialLocationField
            id="edit-location"
            required
            label="Lokasi"
            value={location.id}
            valueLabel={location.label}
            onChange={(id, label) => setLocation({ id, label })}
            error={fieldErrors.locationId}
            disabled={locationLocked}
          />
          {locationLocked ? (
            <p className="text-xs text-muted-foreground">
              Lokasi tidak bisa diubah selama Serial Number masih dalam pengiriman atau di servis.
              Lokasi berubah lewat aksi Kirim dan Terima.
            </p>
          ) : null}
          <ConflictNote text={conflicts.locationId} />
          <div className="flex items-center gap-2">
            <Checkbox
              id="edit-sample"
              checked={sample}
              onCheckedChange={(on) => setSample(on === true)}
            />
            <Label htmlFor="edit-sample">Sample</Label>
          </div>
          <ConflictNote text={conflicts.sample} />
          <div className="space-y-1.5">
            <SerialNoteField
              id="edit-note"
              label="Catatan"
              value={note}
              onChange={setNote}
              error={fieldErrors.note}
            />
            <ConflictNote text={conflicts.note} />
          </div>
          {notice ? (
            <p role="status" className="text-sm text-warning-text">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" color="primary" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={update.isPending || !changed || !valid}
            onClick={() => void submit()}
          >
            {update.isPending ? <BusyLabel>Menyimpan…</BusyLabel> : 'Simpan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
