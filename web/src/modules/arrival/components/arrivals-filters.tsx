import { formatBuLabel } from '@shared/business-units';
import type { ArrivalSummaryDto, BrandDto } from '@shared/contract';
import { LinkMultiField, type LinkOption } from '@/components/link-field';
import { FilterBar, FilterChip, multiFilterDisplay } from '@/components/page/filter-bar';
import { Select } from '@/components/select';
import { liveStatusFilterOptions } from '@/components/soft-delete/status-filter';
import { FILTER_LIST_MAX } from '@/lib/filter-limits';
import { useUrlSyncedText } from '@/modules/access/lib/use-url-synced-text';
import type { ArrivalsSearch } from '../lib/list-filter';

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
      <FilterChip
        label="Tampilan"
        display={view === 'serial' ? 'Per Serial' : null}
        onClear={() => onChange({ view: undefined, groupBy: undefined })}
      >
        <Select
          id="arrival-filter-view"
          label="Tampilan daftar"
          hideLabel
          options={[
            { value: 'entry', label: 'Per Kode Barang Masuk' },
            { value: 'serial', label: 'Per Serial' },
          ]}
          value={view}
          onValueChange={(next) =>
            onChange({ view: next === 'serial' ? 'serial' : undefined, status: undefined })
          }
        />
      </FilterChip>
      {view === 'serial' ? (
        <FilterChip
          label="Kelompok"
          display={groupBy === 'item-entry' ? 'Tipe → Kode BM' : null}
          onClear={() => onChange({ groupBy: undefined })}
        >
          <Select
            id="arrival-filter-group-by"
            label="Urutan pengelompokan"
            hideLabel
            options={[
              { value: 'entry-item', label: 'Kode BM → Tipe' },
              { value: 'item-entry', label: 'Tipe → Kode BM' },
            ]}
            value={groupBy}
            onValueChange={(next) =>
              onChange({ groupBy: next === 'item-entry' ? 'item-entry' : undefined })
            }
          />
        </FilterChip>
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
