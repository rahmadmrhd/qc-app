import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { LinkField, type LinkOption } from '@/components/link-field';
import { brandOptionsQueryOptions, useClBrandOptions } from '../queries';

/**
 * Pilihan Merk untuk admin Country Lock (hanya Merk hidup di Data Item): pencarian di server lewat
 * `clBrands.options`, nama nilai terpilih diresolusi lewat `ids`. Tanpa Tambah dan Buka: Merk dikelola di
 * halaman Merk. `exclude` = id Merk yang tak boleh dipilih lagi (mis. sudah punya profil).
 */
export function BrandField({
  id,
  label,
  value,
  onChange,
  exclude,
  disabled,
  required,
}: {
  id: string;
  label: string;
  value: string | null;
  onChange: (id: string | null) => void;
  exclude?: ReadonlySet<string>;
  disabled?: boolean;
  required?: boolean;
}) {
  const [term, setTerm] = useState('');
  const page = useClBrandOptions(term);
  // Nama yang pernah terlihat (hasil pencarian atau resolusi `ids`) tetap dikenal walau tersaring pencarian berikutnya.
  const remembered = useRef(new Map<string, string>());
  const resolved = useQuery({
    ...brandOptionsQueryOptions({ ids: value === null ? [] : [value] }),
    enabled: value !== null,
  });
  for (const option of resolved.data?.items ?? []) remembered.current.set(option.id, option.name);
  const options: LinkOption[] = [];
  for (const option of page.data?.items ?? []) {
    remembered.current.set(option.id, option.name);
    if (exclude?.has(option.id) && option.id !== value) continue;
    options.push({ id: option.id, label: option.name });
  }
  const labelOf = (brandId: string) => {
    const known = remembered.current.get(brandId);
    if (known !== undefined) return known;
    // Sudah dijawab server tanpa id itu: Merk-nya sudah tidak ada.
    if (resolved.isSuccess && brandId === value) return 'Merk tidak ditemukan';
    return resolved.isError ? 'Gagal memuat nama' : 'Memuat…';
  };
  return (
    <LinkField
      id={id}
      label={label}
      placeholder="Pilih Merk"
      value={value}
      labelOf={labelOf}
      options={options}
      loading={page.isFetching}
      hasMore={page.data?.next != null}
      onSearchChange={setTerm}
      onChange={onChange}
      highlight
      {...(disabled === undefined ? {} : { disabled })}
      {...(required === undefined ? {} : { required })}
    />
  );
}
