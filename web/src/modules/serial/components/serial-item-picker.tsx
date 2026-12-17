import type { ItemDto, SerialItemOptionDto } from '@shared/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { LinkField, type LinkOption } from '@/components/link-field';
import { itemLinkAccess, serialItemCreateAccess } from '@/lib/link-access';
import { meQueryOptions } from '@/modules/auth/queries';
import { useItemCreate } from '@/modules/item/components/item-create-host';
import { serialItemOptionsQueryOptions } from '../queries';

export interface PickedSerialItem {
  itemId: string;
  itemLabel: string;
  serialCount: 1 | 2;
}

export interface SerialItemPickerProps {
  id: string;
  label: string;
  hideLabel?: boolean;
  required?: boolean;
  disabled?: boolean;
  value: { itemId: string; itemLabel: string };
  error?: string | undefined;
  onChange: (next: PickedSerialItem | null) => void;
}

/** Pemilih Item saja (tanpa BU) untuk baris unit baru pada Lapor Rusak / Tambah Unit LP. */
export function SerialItemPicker({
  id,
  label,
  hideLabel = false,
  required = false,
  disabled = false,
  value,
  error,
  onChange,
}: SerialItemPickerProps) {
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<SerialItemOptionDto | null>(null);
  const itemCreate = useItemCreate();
  const me = useQuery(meQueryOptions()).data;
  const create = serialItemCreateAccess(me);
  const openItemHref = itemLinkAccess(me).openItemHref;
  const queryClient = useQueryClient();
  const { data, isFetching } = useQuery(serialItemOptionsQueryOptions(term.trim()));

  const known = new Map<string, SerialItemOptionDto>();
  for (const item of data?.items ?? []) known.set(item.id, item);
  if (picked) known.set(picked.id, picked);

  const options: LinkOption[] = (data?.items ?? []).map((item) => ({
    id: item.id,
    label: item.label,
  }));
  if (picked && !options.some((option) => option.id === picked.id)) {
    options.unshift({ id: picked.id, label: picked.label });
  }

  function selectId(selectedId: string | null) {
    if (selectedId === null) {
      setPicked(null);
      onChange(null);
      return;
    }
    const item = known.get(selectedId);
    if (!item) return;
    setPicked(item);
    onChange({
      itemId: item.id,
      itemLabel: item.label,
      serialCount: item.serialCount === 2 ? 2 : 1,
    });
  }

  function handleCreated(created: ItemDto) {
    const allowed = create.allowedBuIds;
    const option: SerialItemOptionDto = {
      id: created.id,
      label: `${created.brand} ${created.model}`,
      buIds: created.businessUnits.filter((bu) => allowed.includes(bu.id)).map((bu) => bu.id),
      buOptions: created.businessUnits
        .filter((bu) => allowed.includes(bu.id))
        .map((bu) => ({ id: bu.id, code: bu.code, name: bu.name })),
      proofRequired: created.proofRequired,
      proofMin: created.proofMin,
      ...(created.serialCount === 2 ? { serialCount: 2 as const } : {}),
    };
    known.set(option.id, option);
    void queryClient.invalidateQueries({ queryKey: ['serial', 'itemOptions'] });
    selectId(option.id);
  }

  const latestCreated = useRef(handleCreated);
  latestCreated.current = handleCreated;

  return (
    <LinkField
      id={id}
      label={label}
      hideLabel={hideLabel}
      required={required}
      placeholder="Cari merk/tipe item…"
      value={value.itemId === '' ? null : value.itemId}
      labelOf={(optionId) =>
        optionId === value.itemId ? value.itemLabel : (known.get(optionId)?.label ?? optionId)
      }
      options={options}
      loading={isFetching && data === undefined}
      hasMore={data?.nextCursor != null}
      onSearchChange={setTerm}
      searchDebounceMs={200}
      onChange={selectId}
      onCreate={
        create.canCreate && itemCreate.available && !disabled
          ? () =>
              itemCreate.open({
                allowedBuIds: create.allowedBuIds,
                onCreated: (created) => latestCreated.current(created),
              })
          : undefined
      }
      openHref={openItemHref}
      error={error}
      disabled={disabled}
    />
  );
}
