import { normalizeSerial } from '@shared/serials';
import { type ReactNode, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { ImportProblem, ParsedImportRow } from '../lib/column-guess';

const PAGE = 100;

function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="flex justify-center pt-2">
      <Button type="button" variant="outline" color="primary" size="sm" onClick={onMore}>
        Tampilkan {Math.min(PAGE, total - shown)} lagi ({total - shown} tersisa)
      </Button>
    </div>
  );
}

function ListDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="full-on-phone" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            color="primary"
            onClick={() => onOpenChange(false)}
          >
            Tutup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Daftar baris file yang dilewati (tidak sah atau ganda): nomor baris Excel, nilai, dan alasannya. */
export function ImportProblemsDialog({
  open,
  onOpenChange,
  kind,
  problems,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: ImportProblem['kind'];
  problems: readonly ImportProblem[];
}) {
  const [limit, setLimit] = useState(PAGE);
  const list = useMemo(() => problems.filter((p) => p.kind === kind), [problems, kind]);
  return (
    <ListDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setLimit(PAGE);
      }}
      title={kind === 'duplicate' ? 'Serial ganda' : 'Baris ditolak'}
      description={`${list.length} baris dilewati dan tidak akan diimpor.`}
    >
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="bg-muted text-xs text-muted-foreground">
              <th className="border-b px-3 py-2 text-left font-medium">Baris</th>
              <th className="border-b px-3 py-2 text-left font-medium">Nilai</th>
              <th className="border-b px-3 py-2 text-left font-medium">Alasan</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, limit).map((problem, idx) => (
              <tr
                // biome-ignore lint/suspicious/noArrayIndexKey: daftar statis; baris + nilai dapat berulang
                key={`${problem.excelRow}-${idx}`}
              >
                <td className="border-b px-3 py-2 tabular-nums whitespace-nowrap">
                  {problem.excelRow}
                </td>
                <td className="border-b px-3 py-2 font-mono text-xs break-all">
                  {problem.value || <span className="text-muted-foreground">—</span>}
                </td>
                <td className="border-b px-3 py-2">{problem.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore shown={limit} total={list.length} onMore={() => setLimit((n) => n + PAGE)} />
    </ListDialog>
  );
}

/** Pratinjau daftar serial hasil baca file (tanpa rute server), dengan pencarian dan "Tampilkan lagi". */
export function ImportSerialsDialog({
  open,
  onOpenChange,
  rows,
  duplicateCount = 0,
  invalidCount = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: readonly ParsedImportRow[];
  duplicateCount?: number;
  invalidCount?: number;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const filtered = useMemo(() => {
    const raw = query.trim().toLowerCase();
    if (raw === '') return rows;
    const normalized = normalizeSerial(query).toLowerCase();
    return rows.filter(
      (row) =>
        row.serial.toLowerCase().includes(normalized) ||
        (row.serial2 ?? '').toLowerCase().includes(normalized) ||
        row.sku.toLowerCase().includes(raw) ||
        row.cartonId.toLowerCase().includes(raw),
    );
  }, [rows, query]);
  return (
    <ListDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setQuery('');
          setLimit(PAGE);
        }
      }}
      title="Pratinjau serial"
      description={`${rows.length} unit akan diimpor (serial berpasangan dihitung satu unit).${
        duplicateCount + invalidCount > 0
          ? ` Dilewati: ${duplicateCount} serial ganda, ${invalidCount} tidak valid (lihat daftar bermasalah di langkah 1).`
          : ''
      }`}
    >
      <Input
        aria-label="Cari serial, SKU, atau Carton ID"
        placeholder="Cari serial, SKU, atau Carton ID"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setLimit(PAGE);
        }}
      />
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="bg-muted text-xs text-muted-foreground">
              <th className="border-b px-3 py-2 text-left font-medium">Serial</th>
              <th className="border-b px-3 py-2 text-left font-medium">Serial 2</th>
              <th className="border-b px-3 py-2 text-left font-medium">SKU</th>
              <th className="border-b px-3 py-2 text-left font-medium">Carton ID</th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, limit).map((row) => (
              <tr key={`${row.serial}-${row.serial2 ?? ''}`}>
                <td className="border-b px-3 py-2 font-mono text-xs">{row.serial}</td>
                <td className="border-b px-3 py-2 font-mono text-xs">
                  {row.serial2 ?? <span className="text-muted-foreground">—</span>}
                </td>
                <td className="border-b px-3 py-2 whitespace-nowrap">{row.sku}</td>
                <td className="border-b px-3 py-2 font-mono text-xs">
                  {row.cartonId || <span className="text-muted-foreground">—</span>}
                </td>
              </tr>
            ))}
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-4 text-center text-muted-foreground">
                  Tidak ada serial yang cocok.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <ShowMore shown={limit} total={filtered.length} onMore={() => setLimit((n) => n + PAGE)} />
    </ListDialog>
  );
}
