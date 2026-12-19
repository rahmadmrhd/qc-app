import type { QcFormItemOptionDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LinkMultiField, type LinkOption } from '@/components/link-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { qcFormItemOptionsQueryOptions } from '../queries';

/** Tipe terpilih; `qcFormId`/`qcFormName` = form yang kini memakainya (kosong = belum berform). */
export interface PickedTipe {
  id: string;
  label: string;
  qcFormId: string;
  qcFormName: string;
}

export interface TipeFieldProps {
  selected: readonly PickedTipe[];
  onChange: (selected: PickedTipe[]) => void;
  /** Id form yang sedang diedit (kosong untuk form baru): Tipe milik form ini tidak dianggap dipindahkan. */
  formId: string;
  /** Baris "Tambah" (membuka dialog tambah Tipe); tak diberikan = tanpa tombol Tambah. */
  onCreate?: (() => void) | undefined;
}

const toPicked = (option: QcFormItemOptionDto): PickedTipe => ({
  id: option.id,
  label: option.label,
  qcFormId: option.qcFormId,
  qcFormName: option.qcFormName,
});

/** Tipe yang akan dipindahkan dari form lain ke form ini saat disimpan. */
export const movedTipes = (selected: readonly PickedTipe[], formId: string) =>
  selected.filter((tipe) => tipe.qcFormId !== '' && tipe.qcFormId !== formId);

/**
 * Pemilih Tipe (item) yang memakai form ini: `LinkMultiField` dengan pencarian di server (`qcForms.itemOptions`).
 * Tipe yang kini dipakai form lain boleh dipilih, dengan peringatan bahwa Tipe itu akan dipindahkan.
 */
export function TipeField({ selected, onChange, formId, onCreate }: TipeFieldProps) {
  const [term, setTerm] = useState('');
  const { data, isFetching } = useQuery(qcFormItemOptionsQueryOptions(term.trim()));
  const known = new Map<string, PickedTipe>();
  for (const option of data?.items ?? []) known.set(option.id, toPicked(option));
  for (const tipe of selected) known.set(tipe.id, tipe);
  const options: LinkOption[] = (data?.items ?? []).map((option) => ({
    id: option.id,
    label: option.label,
    ...(option.qcFormId !== '' && option.qcFormId !== formId
      ? { description: `Sedang memakai form "${option.qcFormName}"` }
      : {}),
  }));
  const moved = movedTipes(selected, formId);
  return (
    <div className="space-y-3">
      <LinkMultiField
        id="qcform-tipe"
        label="Tipe yang memakai template ini"
        placeholder="Cari merk atau tipe…"
        value={selected.map((tipe) => tipe.id)}
        labelOf={(id) => known.get(id)?.label ?? id}
        options={options}
        loading={isFetching && data === undefined}
        hasMore={data?.nextCursor != null}
        onSearchChange={setTerm}
        searchDebounceMs={200}
        {...(onCreate ? { onCreate, createLabel: 'Tipe' } : {})}
        onChange={(ids) =>
          onChange(
            ids.flatMap((id) => {
              const tipe = known.get(id);
              return tipe ? [tipe] : [];
            }),
          )
        }
      />
      {moved.length > 0 ? (
        <Alert color="warning">
          <AlertDescription>
            <ul className="space-y-0.5">
              {moved.map((tipe) => (
                <li key={tipe.id}>
                  {`${tipe.label} sedang memakai form "${tipe.qcFormName}"; akan dipindahkan ke form ini.`}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
