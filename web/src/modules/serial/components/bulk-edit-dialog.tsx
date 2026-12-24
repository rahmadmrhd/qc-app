import type { SerialItemQcFormDto } from '@shared/contract';
import { useState } from 'react';
import { Select } from '@/components/select';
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
import { type BulkPatch, losesSerial2 } from '../lib/draft';
import { failNoteProblem, type QcVerdict } from '../lib/qc-form';
import { ClearSerial2Dialog } from './clear-serial2-dialog';
import { EMPTY_ITEM_BU, ItemBuField, type ItemBuValue } from './item-bu-field';
import { FAIL_REPORT_HINT, FailNoteField } from './row-verdict';
import { SerialLocationField } from './serial-location-field';
import { SerialNoteField } from './serial-note-field';

export interface BulkEditDialogProps {
  open: boolean;
  count: number;
  /** Banyak baris terpilih yang berstatus Cek ulang (item dan Sample tidak berlaku untuk baris itu). */
  recheckCount?: number;
  /** Banyak baris terpilih (bukan Cek ulang) yang SN 2-nya terisi; mengganti ke item bernomor satu meminta konfirmasi. */
  serial2Count?: number;
  onApply(patch: BulkPatch, itemQcForm?: SerialItemQcFormDto): void;
  onClose(): void;
}

const VERDICT_OPTIONS = [
  { value: '', label: 'Tidak diubah' },
  { value: 'pass', label: 'Lolos' },
  { value: 'fail', label: 'Tidak lolos' },
];

const SAMPLE_OPTIONS = [
  { value: '', label: 'Tidak diubah' },
  { value: 'yes', label: 'Ya' },
  { value: 'no', label: 'Tidak' },
];

/** Ubah massal baris terpilih dalam dialog: hanya kolom yang diisi yang diterapkan (kosong = tidak diubah). */
export function BulkEditDialog({
  open,
  count,
  recheckCount = 0,
  serial2Count = 0,
  onApply,
  onClose,
}: BulkEditDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {/* Isi dimuat hanya selama dialog terbuka: tiap pembukaan mulai dari form kosong. */}
      <DialogContent size="full-on-phone" className="sm:max-w-lg">
        <BulkEditBody
          count={count}
          recheckCount={recheckCount}
          serial2Count={serial2Count}
          onApply={onApply}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function BulkEditBody({
  count,
  recheckCount = 0,
  serial2Count = 0,
  onApply,
  onClose,
}: Pick<BulkEditDialogProps, 'count' | 'recheckCount' | 'serial2Count' | 'onApply' | 'onClose'>) {
  const [confirmClear, setConfirmClear] = useState<BulkPatch | null>(null);
  const [item, setItem] = useState<ItemBuValue>(EMPTY_ITEM_BU);
  const [testDate, setTestDate] = useState('');
  const [location, setLocation] = useState({ id: '', label: '' });
  const [sample, setSample] = useState('');
  const [note, setNote] = useState('');
  const [clearNote, setClearNote] = useState(false);
  const [verdict, setVerdict] = useState<'' | QcVerdict>('');
  const [failNote, setFailNote] = useState('');
  const failProblem = failNoteProblem(verdict === 'fail' ? 'fail' : 'pass', failNote);

  // BU boleh diubah sendiri (tanpa item); item yang dipilih tetap menuntut BU (BU kosong = belum lengkap).
  const itemIncomplete = item.itemId !== '' && item.buId === '';
  const dirty =
    item.itemId !== '' ||
    item.buId !== '' ||
    testDate !== '' ||
    location.id !== '' ||
    sample !== '' ||
    note.trim() !== '' ||
    clearNote ||
    verdict !== '';

  function apply() {
    const patch: BulkPatch = {};
    if (item.itemId !== '') {
      patch.itemId = item.itemId;
      patch.itemLabel = item.itemLabel;
      patch.proofMin = item.proofMin;
      patch.serialCount = item.serialCount ?? 1;
      patch.qcFormRequired = item.qcForm !== undefined;
    }
    if (item.buId !== '') {
      patch.buId = item.buId;
      patch.buLabel = item.buLabel;
    }
    if (testDate !== '') patch.testDate = testDate;
    if (location.id !== '') {
      patch.locationId = location.id;
      patch.locationLabel = location.label;
    }
    if (sample !== '') patch.sample = sample === 'yes';
    if (verdict !== '') {
      patch.verdict = verdict;
      patch.failNote = verdict === 'fail' ? failNote.trim() : '';
    }
    if (clearNote) patch.note = '';
    else if (note.trim() !== '') patch.note = note.trim();
    if (losesSerial2(patch) && serial2Count > 0) {
      setConfirmClear(patch);
      return;
    }
    if (item.itemId !== '' && item.qcForm !== undefined) onApply(patch, item.qcForm);
    else onApply(patch);
  }

  return (
    <>
      <ClearSerial2Dialog
        open={confirmClear !== null}
        count={serial2Count}
        onConfirm={() => {
          if (confirmClear) {
            if (item.itemId !== '' && item.qcForm !== undefined) {
              onApply(confirmClear, item.qcForm);
            } else {
              onApply(confirmClear);
            }
          }
          setConfirmClear(null);
        }}
        onCancel={() => setConfirmClear(null)}
      />
      <DialogHeader>
        <DialogTitle>Ubah {count} baris</DialogTitle>
        <DialogDescription>
          Hanya kolom yang diisi yang diterapkan; kolom kosong tidak mengubah apa-apa.
          {recheckCount > 0
            ? ` ${recheckCount} baris berstatus Cek ulang: item dan Sample tidak diubah untuk baris itu, dan Business Unit yang tidak boleh dipakai cek ulang akan ditandai.`
            : ''}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <ItemBuField
          idPrefix="bulk"
          label="Item (ubah massal)"
          buFieldLabel="Business Unit (ubah massal)"
          value={item}
          onChange={setItem}
        />
        {itemIncomplete ? (
          <p className="text-xs text-destructive-text">Pilih Business Unit untuk item ini.</p>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="bulk-date">Tanggal uji (ubah massal)</Label>
          <Input
            id="bulk-date"
            type="date"
            value={testDate}
            onChange={(event) => setTestDate(event.target.value)}
          />
        </div>
        <SerialLocationField
          id="bulk-location"
          label="Lokasi (ubah massal)"
          value={location.id}
          onChange={(id, label) => setLocation({ id, label })}
        />
        <Select
          id="bulk-sample"
          label="Sample (ubah massal)"
          value={sample}
          options={SAMPLE_OPTIONS}
          onValueChange={setSample}
        />
        <div className="space-y-1.5">
          <Select
            id="bulk-verdict"
            label="Hasil (ubah massal)"
            value={verdict}
            options={VERDICT_OPTIONS}
            onValueChange={(next) => setVerdict(next === 'pass' || next === 'fail' ? next : '')}
          />
          {verdict === 'fail' ? (
            <>
              <FailNoteField id="bulk-fail-note" value={failNote} onChange={setFailNote} />
              <p className="text-xs text-muted-foreground">{FAIL_REPORT_HINT}</p>
            </>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <SerialNoteField
            id="bulk-note"
            label="Catatan (ubah massal)"
            value={note}
            disabled={clearNote}
            onChange={setNote}
          />
          <p className="text-xs text-muted-foreground">Kosong = tidak diubah.</p>
          <div className="flex items-center gap-2">
            <Checkbox
              id="bulk-clear-note"
              checked={clearNote}
              onCheckedChange={(on) => setClearNote(on === true)}
            />
            <Label htmlFor="bulk-clear-note" className="text-xs font-normal">
              Kosongkan catatan
            </Label>
          </div>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" color="primary" onClick={onClose}>
          Batal
        </Button>
        <Button
          type="button"
          disabled={!dirty || itemIncomplete || failProblem !== null}
          onClick={apply}
        >
          Terapkan ke {count} baris
        </Button>
      </DialogFooter>
    </>
  );
}
