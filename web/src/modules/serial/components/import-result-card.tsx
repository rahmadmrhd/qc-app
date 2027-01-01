import { useState } from 'react';
import { MobileCard } from '@/components/mobile/mobile-card';
import { Select } from '@/components/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import type { SameDate } from '../lib/import-save';
import type { Decision, Hold } from '../lib/import-units';

export interface ResultRow {
  /** `rowKey` berkas. */
  key: string;
  clientId: string;
  serial: string;
  serial2?: string | undefined;
  /** SN 2 yang diabaikan (Tipe satu nomor). */
  dropped2?: string | undefined;
  typeLabel: string;
  testDate: string;
  status: { text: string; tone: string };
  badges: readonly string[];
  ignored: 'row' | 'type' | null;
  hold: Hold | null;
  /** Kolom isian SN 2 tampil karena baris ini menunggu nomornya. */
  askSecond: boolean;
  typed2: string | undefined;
  /** Ada keputusan pengguna yang bisa dibatalkan. */
  decided: boolean;
  /** Didahulukan dalam daftar. */
  attention: boolean;
  choice: { value: SameDate | ''; options: { value: SameDate; label: string }[] } | null;
}

const ROWS_PER_PAGE = 100;

const BULK_LABELS: Partial<Record<Hold, string>> = {
  missing2: 'SN 2 kosong',
  same: 'SN 2 sama dengan SN 1',
  bad2: 'SN 2 tidak sah',
  swap: 'SN 1 tampak MAC',
  recorded2: 'SN 2 sudah tercatat',
  duplicate: 'serial ganda',
  refused: 'ditolak',
};

/** Nilai baru dipakai saat Enter atau keluar dari kolom, agar tidak memeriksa ke server tiap ketukan. */
function SecondSerialInput({
  serial,
  value,
  invalid,
  disabled,
  onCommit,
}: {
  serial: string;
  value: string;
  invalid: boolean;
  disabled: boolean;
  onCommit: (value: string) => void;
}) {
  return (
    <Input
      aria-label={`SN 2 untuk ${serial}`}
      aria-invalid={invalid}
      placeholder="SN 2"
      className="mt-1 min-w-36 font-mono"
      autoComplete="off"
      defaultValue={value}
      disabled={disabled}
      onBlur={(event) => onCommit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        // Enter di formulir akan menekan Simpan.
        event.preventDefault();
        onCommit(event.currentTarget.value);
      }}
    />
  );
}

/** Kartu "Hasil per serial": 100 baris per muat, yang perlu keputusan paling atas. */
export function ImportResultCard({
  rows,
  locked,
  onSkip,
  onDecide,
  onChoose,
}: {
  rows: readonly ResultRow[];
  /** Sesudah kiriman pertama keputusan terkunci. */
  locked: boolean;
  onSkip: (keys: string[], ignored: boolean) => void;
  /** `null` = batalkan keputusan baris. */
  onDecide: (keys: string[], patch: Decision | null) => void;
  onChoose: (row: ResultRow, value: SameDate) => void;
}) {
  const desktop = useIsDesktop();
  const [shown, setShown] = useState(ROWS_PER_PAGE);
  const [editing, setEditing] = useState<string | null>(null);
  const visible = [
    ...rows.filter((row) => row.attention),
    ...rows.filter((row) => !row.attention),
  ].slice(0, shown);

  const groups = new Map<Hold, string[]>();
  for (const row of rows) {
    if (row.hold && BULK_LABELS[row.hold]) {
      groups.set(row.hold, [...(groups.get(row.hold) ?? []), row.key]);
    }
  }
  const swaps = groups.get('swap');
  const recorded = groups.get('recorded2');

  const small = (
    label: string,
    onClick: () => void,
    name: string = label,
    color: 'secondary' | 'warning' | 'primary' = 'secondary',
  ) => (
    <Button
      key={name}
      type="button"
      size="sm"
      variant="outline"
      color={color}
      aria-label={name}
      onClick={onClick}
    >
      {label}
    </Button>
  );

  function serialCell(row: ResultRow) {
    const open = !locked && (row.askSecond || editing === row.key);
    return (
      <div className="font-mono text-xs break-all">
        <div>{row.serial}</div>
        {open ? (
          <SecondSerialInput
            serial={row.serial}
            value={row.typed2 ?? ''}
            invalid={row.hold === 'same' || row.hold === 'bad2' || row.hold === 'duplicate'}
            disabled={locked}
            onCommit={(value) => {
              setEditing(null);
              if (value !== (row.typed2 ?? '')) onDecide([row.key], { typed2: value });
            }}
          />
        ) : row.serial2 ? (
          <div>{row.serial2}</div>
        ) : null}
        {row.dropped2 ? (
          <div className="text-muted-foreground line-through">{row.dropped2}</div>
        ) : null}
      </div>
    );
  }

  function actions(row: ResultRow) {
    if (locked || row.ignored === 'type') return null;
    if (row.ignored) {
      return small(
        'Batal abaikan',
        () => onSkip([row.key], false),
        `Batal abaikan serial ${row.serial}`,
      );
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {row.hold === 'swap' ? (
          <>
            {small(
              'Tukar',
              () => onDecide([row.key], { swap: 'swapped' }),
              `Tukar ${row.serial}`,
              'warning',
            )}
            {small(
              'Pakai apa adanya',
              () => onDecide([row.key], { swap: 'as-is' }),
              `Pakai apa adanya ${row.serial}`,
            )}
          </>
        ) : null}
        {row.hold === 'recorded2'
          ? small(
              'Tetap simpan',
              () => onDecide([row.key], { keepRecorded: true }),
              `Tetap simpan ${row.serial}`,
              'warning',
            )
          : null}
        {row.decided && !row.askSecond
          ? small(
              'Ubah',
              () => (row.typed2 === undefined ? onDecide([row.key], null) : setEditing(row.key)),
              `Ubah ${row.serial}`,
              'primary',
            )
          : null}
        {small('Abaikan', () => onSkip([row.key], true), `Abaikan serial ${row.serial}`)}
      </div>
    );
  }

  function result(row: ResultRow) {
    return (
      <div className="space-y-1">
        <p className={row.status.tone}>{row.status.text}</p>
        {row.badges.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {row.badges.map((badge) => (
              <Badge key={badge} color="info" variant="soft">
                {badge}
              </Badge>
            ))}
          </div>
        ) : null}
        {row.choice ? (
          <Select
            id={`serial-import-same-${row.clientId}`}
            label={`BU untuk ${row.serial}`}
            hideLabel
            placeholder="Pilih BU"
            value={row.choice.value}
            options={row.choice.options}
            onValueChange={(value) => onChoose(row, value as SameDate)}
          />
        ) : null}
      </div>
    );
  }

  return (
    <section aria-label="Hasil per serial" className="rounded-lg border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <h2 className="text-sm font-semibold">Hasil per serial</h2>
        <Badge color="secondary" variant="soft">
          {rows.length} baris
        </Badge>
      </header>
      {!locked && groups.size > 0 ? (
        <div className="flex flex-wrap gap-2 border-b px-3 py-2.5">
          {[...groups].map(([hold, keys]) =>
            small(`Abaikan ${keys.length}: ${BULK_LABELS[hold]}`, () => onSkip(keys, true)),
          )}
          {swaps ? (
            <>
              {small(
                `Tukar ${swaps.length}`,
                () => onDecide(swaps, { swap: 'swapped' }),
                undefined,
                'warning',
              )}
              {small(`Pakai apa adanya ${swaps.length}`, () => onDecide(swaps, { swap: 'as-is' }))}
            </>
          ) : null}
          {recorded
            ? small(
                `Tetap simpan ${recorded.length}`,
                () => onDecide(recorded, { keepRecorded: true }),
                undefined,
                'warning',
              )
            : null}
        </div>
      ) : null}

      {desktop ? (
        <div className="max-h-[60dvh] overflow-auto">
          <table
            aria-label="Hasil per baris"
            className="w-full border-separate border-spacing-0 text-sm"
          >
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                {['Serial', 'Tipe', 'Tanggal uji', 'Hasil', 'Aksi'].map((title) => (
                  <th key={title} className="sticky top-0 border-b bg-muted px-3 py-2 font-medium">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.clientId} className="align-top">
                  <td className="border-b px-3 py-2">{serialCell(row)}</td>
                  <td className="border-b px-3 py-2">{row.typeLabel}</td>
                  <td className="border-b px-3 py-2 whitespace-nowrap">{row.testDate}</td>
                  <td className="border-b px-3 py-2">{result(row)}</td>
                  <td className="border-b px-3 py-2">{actions(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-2 p-3">
          {visible.map((row) => (
            <MobileCard
              key={row.clientId}
              title={serialCell(row)}
              meta={[
                { id: 'type', label: 'Tipe', value: row.typeLabel },
                { id: 'date', label: 'Tanggal uji', value: row.testDate },
                { id: 'result', label: 'Hasil', value: result(row) },
              ]}
              footer={actions(row)}
            />
          ))}
        </ul>
      )}

      {rows.length > visible.length ? (
        <div className="flex items-center justify-center gap-3 p-2 text-xs">
          <span className="text-muted-foreground">
            {visible.length} dari {rows.length} baris ditampilkan
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            onClick={() => setShown((count) => count + ROWS_PER_PAGE)}
          >
            Muat lebih banyak
          </Button>
        </div>
      ) : null}
    </section>
  );
}
