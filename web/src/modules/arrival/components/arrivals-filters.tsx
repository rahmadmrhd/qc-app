import { formatBuLabel } from '@shared/business-units';
import type { ArrivalSummaryDto, BrandDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LinkMultiField, type LinkOption } from '@/components/link-field';
import { FilterBar, FilterChip, multiFilterDisplay } from '@/components/page/filter-bar';
import { Select } from '@/components/select';
import { liveStatusFilterOptions } from '@/components/soft-delete/status-filter';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FILTER_LIST_MAX } from '@/lib/filter-limits';
import { useUrlSyncedText } from '@/modules/access/lib/use-url-synced-text';
import type { ArrivalsSearch } from '../lib/list-filter';
import { arrivalTypeOptionsQueryOptions } from '../queries';

export interface ArrivalsFiltersProps {
  search: ArrivalsSearch;
  onChange: (patch: Partial<ArrivalsSearch>) => void;
  /** Daftar merk dari `brands.list` (bila pengguna punya `item: view` atau `arrival: view`). */
  brands?: readonly BrandDto[] | undefined;
  /** Baris yang sedang tampil, dipakai melengkapi opsi merk bila pengguna tak punya `item: view`. */
  rows?: readonly ArrivalSummaryDto[] | undefined;
  /** BU hidup yang boleh dibaca pada modul `arrival`. */
  businessUnits: readonly { id: string; code: string; name: string }[];
  /** Tampilkan filter Status (Hidup/Terhapus) hanya bagi pemegang `arrival: edit`. */
  canEdit: boolean;
}

const INACTIVE = ' — nonaktif';

/** Bar pencarian dan chip filter halaman daftar Barang Masuk (`LinkMultiField` untuk Brand & BU, `Select` untuk Status). */
export function ArrivalsFilters({
  search,
  onChange,
  brands,
  rows,
  businessUnits,
  canEdit,
}: ArrivalsFiltersProps) {
  const [text, setText] = useUrlSyncedText(search.q ?? '', (value) =>
    onChange({ q: value || undefined }),
  );

  const brandMap = new Map<string, LinkOption>();
  for (const brand of brands ?? []) {
    brandMap.set(brand.id, {
      id: brand.id,
      label: brand.status === 'active' ? brand.name : `${brand.name}${INACTIVE}`,
    });
  }
  for (const row of rows ?? []) {
    if (!brandMap.has(row.brandId)) {
      brandMap.set(row.brandId, { id: row.brandId, label: row.brandName });
    }
  }
  const brandOptions = [...brandMap.values()];
  const brandIds = search.brandIds ?? [];
  const brandName = (id: string) => brandMap.get(id)?.label;

  const buOptions: LinkOption[] = businessUnits.map((bu) => ({
    id: bu.id,
    label: formatBuLabel(bu),
  }));
  const buIds = search.buIds ?? [];
  const buName = (id: string) => buOptions.find((option) => option.id === id)?.label;

  const itemIds = search.itemIds ?? [];
  const [typeQuery, setTypeQuery] = useState('');
  const types = useQuery(arrivalTypeOptionsQueryOptions(typeQuery.trim()));
  // Nama tipe terpilih diresolusi terpisah: bisa di luar halaman hasil pencarian.
  const chosenTypes = useQuery({
    ...arrivalTypeOptionsQueryOptions('', itemIds),
    enabled: itemIds.length > 0,
  });
  const typeMap = new Map(
    [...(types.data?.items ?? []), ...(chosenTypes.data?.items ?? [])].map((t) => [t.id, t.label]),
  );
  const typeName = (id: string) => typeMap.get(id) ?? 'Tipe tidak dikenal';

  const view = search.view === 'serial' ? 'serial' : 'entry';
  const groupBy = search.groupBy === 'item-entry' ? 'item-entry' : 'entry-item';
  const statusOptions = view === 'serial' ? [] : liveStatusFilterOptions(canEdit);
  const status: 'live' | 'deleted' = search.status === 'deleted' && canEdit ? 'deleted' : 'live';

  return (
    <FilterBar
      search={{
        value: text,
        onChange: setText,
        placeholder:
          view === 'serial'
            ? 'Cari nomor serial atau Carton ID'
            : 'Cari nomor entry, No PO, atau nama Brand',
        label: 'Cari Barang Masuk',
      }}
    >
      <Tabs
        value={view}
        onValueChange={(next) =>
          onChange({ view: next === 'serial' ? 'serial' : undefined, status: undefined })
        }
      >
        <TabsList aria-label="Tampilan daftar">
          <TabsTrigger value="entry">Per Kode Barang Masuk</TabsTrigger>
          <TabsTrigger value="serial">Per Serial</TabsTrigger>
        </TabsList>
      </Tabs>
      {view === 'serial' ? (
        <Tabs
          value={groupBy}
          onValueChange={(next) =>
            onChange({ groupBy: next === 'item-entry' ? 'item-entry' : undefined })
          }
        >
          <TabsList aria-label="Urutan pengelompokan">
            <TabsTrigger value="entry-item">Kode BM → Tipe</TabsTrigger>
            <TabsTrigger value="item-entry">Tipe → Kode BM</TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}
      {view === 'entry' && (brandOptions.length > 0 || brandIds.length > 0) ? (
        <FilterChip
          label="Brand"
          display={multiFilterDisplay(brandIds.map((id) => brandName(id) ?? 'Brand tidak dikenal'))}
          onClear={() => onChange({ brandIds: undefined })}
        >
          <LinkMultiField
            maxSelected={FILTER_LIST_MAX}
            id="arrival-filter-brand"
            label="Filter brand"
            hideLabel
            placeholder="Semua brand"
            options={brandOptions}
            localFilter
            highlight
            value={brandIds}
            labelOf={(id) => brandName(id) ?? 'Brand tidak dikenal'}
            onChange={(next) => onChange({ brandIds: next.length > 0 ? next : undefined })}
          />
        </FilterChip>
      ) : null}
      {buOptions.length > 0 || buIds.length > 0 ? (
        <FilterChip
          label="BU"
          display={multiFilterDisplay(buIds.map((id) => buName(id) ?? 'BU tidak dikenal'))}
          onClear={() => onChange({ buIds: undefined })}
        >
          <LinkMultiField
            maxSelected={FILTER_LIST_MAX}
            id="arrival-filter-bu"
            label="Filter business unit"
            hideLabel
            placeholder="Semua BU"
            options={buOptions}
            localFilter
            highlight
            value={buIds}
            labelOf={(id) => buName(id) ?? 'BU tidak dikenal'}
            onChange={(next) => onChange({ buIds: next.length > 0 ? next : undefined })}
          />
        </FilterChip>
      ) : null}
      <FilterChip
        label="Tipe"
        display={multiFilterDisplay(itemIds.map(typeName))}
        onClear={() => onChange({ itemIds: undefined })}
      >
        <LinkMultiField
          maxSelected={FILTER_LIST_MAX}
          id="arrival-filter-type"
          label="Filter tipe"
          hideLabel
          placeholder="Semua tipe"
          options={types.data?.items ?? []}
          loading={types.isPending}
          hasMore={types.data?.nextCursor != null}
          onSearchChange={setTypeQuery}
          searchDebounceMs={250}
          value={itemIds}
          labelOf={typeName}
          onChange={(next) => onChange({ itemIds: next.length > 0 ? next : undefined })}
        />
      </FilterChip>
      {statusOptions.length > 0 ? (
        <FilterChip
          label="Status"
          display={status === 'deleted' ? 'Terhapus' : null}
          onClear={() => onChange({ status: undefined })}
        >
          <Select
            id="arrival-filter-status"
            label="Filter status"
            hideLabel
            options={statusOptions}
            value={status}
            onValueChange={(next) =>
              onChange({ status: next === 'deleted' ? 'deleted' : undefined })
            }
          />
        </FilterChip>
      ) : null}
    </FilterBar>
  );
}
