import {
  type AfterEditEvent,
  type BeforeRangeSaveDataDetails,
  type ColumnDataSchemaModel,
  type ColumnRegular,
  type ColumnTemplateProp,
  RevoGrid,
  Template,
} from '@revolist/react-datagrid';
import {
  type ComponentType,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Select } from '@/components/select';
import { Button } from '@/components/ui/button';
import { forcePlainPaste } from '../lib/plain-paste';
import { SHEET_ROLE_OPTIONS, type SheetRole } from '../lib/sheet-import';
import './import-grid.css';

export interface GridColumn {
  key: string;
  title: string;
  role: SheetRole;
  mono: boolean;
}

export interface GridRow {
  key: string; // rowKey
  excelRow: number;
  cells: Record<string, string>; // per GridColumn.key
  issue?: string;
  badCells: readonly string[]; // GridColumn.key
  ignored: boolean;
  /** "Pakai apa adanya" hanya untuk dua nomor dalam satu sel tanpa baris baru. */
  asIs?: boolean;
}

export interface ImportGridProps {
  columns: readonly GridColumn[];
  rows: readonly GridRow[]; // sudah disaring pemanggil
  onEdit: (changes: { rowKey: string; column: string; value: string }[]) => void;
  onRole: (column: string, role: SheetRole) => void;
  onToggleIgnore: (rowKey: string, ignore: boolean) => void;
  onAsIs: (rowKey: string) => void;
}

const ROW_NUM_PROP = '__excelRow';
const ISSUE_PROP = '__issue';
const ROW_SIZE = 40;

interface InternalRow {
  __rowKey: string;
  __excelRow: number;
  __issue: string;
  __badCells: readonly string[];
  __ignored: boolean;
  __asIs: boolean;
  [prop: string]: unknown;
}

interface GridCallbacks {
  onRole: (column: string, role: SheetRole) => void;
  onToggleIgnore: (rowKey: string, ignore: boolean) => void;
  onAsIs: (rowKey: string) => void;
  /** Keadaan baris saat tombolnya ditekan (`pointerdown`), sebelum editor tersimpan. */
  pressed: { current: boolean | null };
}

type AnyTemplateProps = ColumnDataSchemaModel | ColumnTemplateProp;

function stopGridEvent(event: ReactMouseEvent | ReactPointerEvent) {
  event.stopPropagation();
}

function useDarkClass(): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  );
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const root = document.documentElement;
    const sync = () => setDark(root.classList.contains('dark'));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

type HeaderCellProps = ColumnTemplateProp & {
  callbacksRef: { current: GridCallbacks };
  idPrefix: string;
  colKey: string;
  colTitle: string;
  colRole: SheetRole;
  colIndex: number;
};

function HeaderRoleCell({
  callbacksRef,
  idPrefix,
  colKey,
  colTitle,
  colRole,
  colIndex,
}: HeaderCellProps) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hanya menahan event agar klik Select tidak memicu aksi header RevoGrid
    <div
      className="import-grid-header-cell"
      onMouseDown={stopGridEvent}
      onPointerDown={stopGridEvent}
      onClick={stopGridEvent}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') event.preventDefault();
      }}
    >
      <span className="import-grid-header-title" title={colTitle}>
        {colTitle}
      </span>
      <Select
        id={`${idPrefix}-col-${colIndex}`}
        label={`Peran kolom ${colTitle}`}
        hideLabel
        className="space-y-0"
        value={colRole}
        options={SHEET_ROLE_OPTIONS}
        onValueChange={(value) => callbacksRef.current.onRole(colKey, value as SheetRole)}
      />
    </div>
  );
}

type IssueCellProps = ColumnDataSchemaModel<InternalRow> & {
  callbacksRef: { current: GridCallbacks };
};

function IssueCell({ model, callbacksRef }: IssueCellProps) {
  if (!model) return null;
  const rowKey = model.__rowKey;
  const issue = model.__issue;
  const ignored = model.__ignored;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hanya menahan event agar tombol tidak memicu seleksi sel RevoGrid
    // biome-ignore lint/a11y/useKeyWithClickEvents: pembungkus bukan kontrol interaktif; tombol di dalamnya menangani keyboard
    <div
      className="import-grid-issue-cell"
      onMouseDown={stopGridEvent}
      onPointerDown={stopGridEvent}
      onClick={stopGridEvent}
    >
      {issue ? (
        <span className="text-xs text-destructive-text" title={issue}>
          {issue}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">{ignored ? 'Diabaikan' : '—'}</span>
      )}
      <Button
        type="button"
        variant="outline"
        color="secondary"
        size="xs"
        data-ignored={ignored}
        onClick={(event) => {
          const { pressed, onToggleIgnore } = callbacksRef.current;
          // detail 0 = dari keyboard: arah yang tercatat saat pointerdown bisa sisa klik yang batal.
          const seen = event.detail === 0 ? ignored : (pressed.current ?? ignored);
          onToggleIgnore(rowKey, !seen);
          pressed.current = null;
        }}
      >
        {ignored ? 'Batal abaikan' : 'Abaikan'}
      </Button>
      {model.__asIs ? (
        <Button
          type="button"
          variant="outline"
          color="warning"
          size="xs"
          onClick={() => callbacksRef.current.onAsIs(rowKey)}
        >
          Pakai apa adanya
        </Button>
      ) : null}
    </div>
  );
}

const headerTemplate = Template(
  HeaderRoleCell as unknown as ComponentType<AnyTemplateProps>,
  undefined,
  {
    key: (ctx) => `hdr-${String(ctx.prop)}`,
  },
);
const issueTemplate = Template(IssueCell as unknown as ComponentType<AnyTemplateProps>, undefined, {
  key: (ctx) =>
    `issue-${String(((ctx as ColumnDataSchemaModel).model as InternalRow | undefined)?.__rowKey ?? (ctx as ColumnDataSchemaModel).rowIndex)}`,
});

function cellTextValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

function isRangeEdit(
  detail: AfterEditEvent<InternalRow>,
): detail is BeforeRangeSaveDataDetails<InternalRow> {
  return 'models' in detail;
}

/** Tabel spreadsheet impor Serial Number berbasis `@revolist/react-datagrid` (dimuat malas). */
export default function ImportGrid({
  columns,
  rows,
  onEdit,
  onRole,
  onToggleIgnore,
  onAsIs,
}: ImportGridProps): JSX.Element {
  const idPrefix = useId().replace(/:/g, '');
  const dark = useDarkClass();
  // `beforepaste` berasal dari elemen di dalam grid, jadi tidak ada sebagai prop pembungkus React.
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wrap = wrapRef.current;
    const listen = forcePlainPaste as unknown as EventListener;
    wrap?.addEventListener('beforepaste', listen);
    return () => wrap?.removeEventListener('beforepaste', listen);
  }, []);
  const pressed = useRef<boolean | null>(null);
  const callbacksRef = useRef<GridCallbacks>({
    onRole,
    onToggleIgnore,
    onAsIs,
    pressed,
  });
  callbacksRef.current = {
    onRole,
    onToggleIgnore,
    onAsIs,
    pressed,
  };

  const { propByKey, keyByProp } = useMemo(() => {
    const byKey = new Map<string, string>();
    const byProp = new Map<string, string>();
    columns.forEach((col, index) => {
      const prop = `c${index}`;
      byKey.set(col.key, prop);
      byProp.set(prop, col.key);
    });
    return { propByKey: byKey, keyByProp: byProp };
  }, [columns]);

  // Salinan datar per baris agar mutasi in-place RevoGrid tidak mengubah props milik pemanggil.
  const source = useMemo<InternalRow[]>(
    () =>
      rows.map((row) => {
        const entry: InternalRow = {
          __rowKey: row.key,
          __excelRow: row.excelRow,
          __issue: row.issue ?? '',
          __badCells: row.badCells,
          __ignored: row.ignored,
          __asIs: row.asIs === true,
        };
        for (const col of columns) {
          const prop = propByKey.get(col.key);
          if (prop) entry[prop] = row.cells[col.key] ?? '';
        }
        return entry;
      }),
    [rows, columns, propByKey],
  );

  // Kunci struktur kolom agar header Select hanya dibuat ulang ketika definisi kolom berubah.
  const colSignature = columns
    .map((col) => `${col.key}:${col.title}:${col.role}:${col.mono}`)
    .join('|');

  // biome-ignore lint/correctness/useExhaustiveDependencies: colSignature mewakili seluruh field columns yang memengaruhi definisi kolom RevoGrid
  const gridColumns = useMemo<ColumnRegular[]>(() => {
    const rowNumCol: ColumnRegular = {
      prop: ROW_NUM_PROP,
      name: 'Baris',
      pin: 'colPinStart',
      readonly: true,
      size: 64,
      cellProperties: () => ({ class: { 'import-grid-row-num': true } }),
    };

    const dataCols: ColumnRegular[] = columns.map((col, index) => {
      const prop = `c${index}`;
      return {
        prop,
        name: col.title,
        size: 196,
        columnTemplate: (h, ctx) =>
          headerTemplate(h, {
            ...ctx,
            callbacksRef,
            idPrefix,
            colKey: col.key,
            colTitle: col.title,
            colRole: col.role,
            colIndex: index,
          } as unknown as AnyTemplateProps),
        cellProperties: ({ model }) => {
          const row = model as InternalRow | undefined;
          return {
            class: {
              'import-grid-mono': col.mono,
              'import-grid-bad-cell': Boolean(row?.__badCells.includes(col.key)),
              'import-grid-ignored-row': Boolean(row?.__ignored),
            },
          };
        },
      };
    });

    const issueCol: ColumnRegular = {
      prop: ISSUE_PROP,
      name: 'Pemeriksaan',
      readonly: true,
      size: 460,
      cellTemplate: (h, ctx) =>
        issueTemplate(h, {
          ...ctx,
          callbacksRef,
        } as unknown as AnyTemplateProps),
    };

    return [rowNumCol, ...dataCols, issueCol];
  }, [colSignature, idPrefix]);

  function handleAfterEdit(event: CustomEvent<AfterEditEvent<InternalRow>>) {
    const detail = event.detail;
    if (!detail) return;
    const changes: { rowKey: string; column: string; value: string }[] = [];

    if (isRangeEdit(detail)) {
      for (const [rowIndexText, patch] of Object.entries(detail.data)) {
        const rowIndex = Number(rowIndexText);
        const model = detail.models[rowIndex] ?? source[rowIndex];
        const rowKey = model?.__rowKey;
        if (!rowKey || !patch || typeof patch !== 'object') continue;
        for (const [prop, value] of Object.entries(patch)) {
          const column = keyByProp.get(prop);
          if (!column) continue;
          changes.push({ rowKey, column, value: cellTextValue(value) });
        }
      }
    } else {
      const column = keyByProp.get(String(detail.prop));
      const rowKey = detail.model?.__rowKey ?? source[detail.rowIndex]?.__rowKey;
      if (column && rowKey) {
        changes.push({ rowKey, column, value: cellTextValue(detail.val) });
      }
    }

    if (changes.length > 0) onEdit(changes);
  }

  // Ganti tab atau saring baris membuang editor yang terbuka tanpa peristiwa apa pun. Simpan lebih dulu, selagi
  // grid masih memuat data asalnya. `pointerdown` mendahului `click` yang mengganti data.
  useEffect(() => {
    const commit = (event: Event) => {
      const button = (event.target as Element | null)?.closest<HTMLElement>('[data-ignored]');
      pressed.current = button ? button.dataset.ignored === 'true' : null;
      const input = wrapRef.current?.querySelector<HTMLInputElement>('revogr-edit input');
      if (!input || event.target === input) return;
      input.dispatchEvent(
        // Tanpa bubbles: pendengar RevoGrid di document memindahkan fokus dan menggeser tabel sebelum klik sampai.
        new window.KeyboardEvent('keydown', { key: 'Tab', code: 'Tab' }),
      );
      // Tanpa pemindahan fokus, editor harus ditutup sendiri.
      void wrapRef.current?.querySelector('revo-grid')?.clearFocus?.();
    };
    document.addEventListener('pointerdown', commit, true);
    return () => document.removeEventListener('pointerdown', commit, true);
  }, []);

  // Enter di isian editor tidak boleh men-submit <form> induk. Di sel terfokus jangan dicegah: RevoGrid
  // mengabaikan peristiwa yang sudah dicegah, sehingga editor tidak terbuka.
  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' && (event.target as HTMLElement).closest('input')) {
      event.preventDefault();
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pembungkus hanya mencegah Enter dari grid men-submit form induk
    <div ref={wrapRef} className="import-grid-wrap" onKeyDown={handleKeyDown}>
      <RevoGrid
        theme={dark ? 'darkCompact' : 'compact'}
        columns={gridColumns}
        source={source}
        range
        rowSize={ROW_SIZE}
        resize
        // Tanpa ini ketikan dibuang bila pengguna mengklik tempat lain.
        applyOnClose
        onAfteredit={handleAfterEdit as unknown as (e: CustomEvent<AfterEditEvent>) => void}
      />
    </div>
  );
}
