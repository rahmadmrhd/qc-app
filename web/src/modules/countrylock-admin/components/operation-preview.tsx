import { pathKey } from '@shared/countrylock-bundle';
import type {
  ClFileClashChoice,
  ClOperation,
  ClOperationPreviewDto,
} from '@shared/countrylock-operations';
import { type ReactNode, useId } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AREA_LABELS } from '../lib/labels';
import type { Place } from './destination-picker';
import { routerChangeText } from './router-checklist';

const DELETE_NOTE =
  'Riwayat revisinya tetap tersimpan di server; berkas dapat dibuat lagi dengan nama yang sama. Bundel yang sudah terbit tidak terpengaruh.';
const NO_IMPACT = 'Tidak ada skrip, firmware, atau pekerjaan router yang terdampak.';

export type FolderClashChoice = 'merge' | 'rename';

export interface OperationPreviewProps {
  preview: ClOperationPreviewDto;
  operation: ClOperation;
  /** Area dan jalur sasaran saat ini. */
  area: Place['area'];
  path: string;
  /** Sasaran folder yang tidak berisi berkas: daftar perubahan berkasnya kosong, jadi barisnya disusun di sini. */
  emptyFolder: boolean;
  /** Folder baru dari pemilih pohon yang ikut dibuat. */
  added: readonly Place[];
  onFolderChoice: (choice: FolderClashChoice) => void;
  onFileChoice: (changes: Record<string, ClFileClashChoice>) => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-1">
      <h3 id={id} className="font-medium">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Lines({ items }: { items: readonly string[] }) {
  return (
    <ul className="space-y-1">
      {items.map((item, index) => (
        // Dua baris dapat bertuliskan sama (mis. label firmware kembar), jadi posisinya ikut menjadi kunci.
        // biome-ignore lint/suspicious/noArrayIndexKey: daftar hanya-baca yang diganti utuh tiap pratinjau
        <li key={`${index}:${item}`} className="break-all">
          {item}
        </li>
      ))}
    </ul>
  );
}

function Choice({
  label,
  pressed,
  disabled,
  onClick,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      color="primary"
      variant={pressed ? 'solid' : 'outline'}
      className="touch:min-h-11"
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

/** Satu bentrok nama: keterangan dan pilihannya. */
function ClashGroup({
  title,
  notes,
  children,
}: {
  title: string;
  notes: readonly string[];
  children: ReactNode;
}) {
  return (
    <fieldset className="min-w-0 rounded-lg border p-3">
      <legend className="px-1 font-medium break-all">{title}</legend>
      <div className="space-y-2">
        {notes.map((note) => (
          <p key={note} className="break-all text-muted-foreground">
            {note}
          </p>
        ))}
        <div className="flex flex-wrap gap-2">{children}</div>
      </div>
    </fieldset>
  );
}

function Clashes({
  preview,
  operation,
  onFolderChoice,
  onFileChoice,
}: Pick<OperationPreviewProps, 'preview' | 'operation' | 'onFolderChoice' | 'onFileChoice'>) {
  if (operation.type !== 'move') return null;
  const { folderClash, clashes } = preview;
  const chosen = operation.onFileClash ?? {};
  /** Pilihan berikutnya: hanya berkas yang memang bentrok di pratinjau ini. */
  const next = (pick: (id: string, canOverwrite: boolean) => ClFileClashChoice | undefined) => {
    const result: Record<string, ClFileClashChoice> = {};
    for (const clash of clashes) {
      const choice = pick(clash.fileId, clash.canOverwrite);
      if (choice !== undefined) result[clash.fileId] = choice;
    }
    onFileChoice(result);
  };
  return (
    <>
      {folderClash === null ? null : (
        <ClashGroup
          title={`Tujuan "${folderClash.path}" sudah ada`}
          notes={[
            folderClash.renamedTo !== null
              ? `→ menjadi ${folderClash.renamedTo}`
              : folderClash.canMerge
                ? 'Gabungkan isinya, atau simpan sebagai folder bernama baru'
                : 'Ada berkas bernama sama',
          ]}
        >
          <Choice
            label="Gabungkan"
            pressed={operation.onFolderClash === 'merge'}
            disabled={!folderClash.canMerge}
            onClick={() => onFolderChoice('merge')}
          />
          <Choice
            label="Nama otomatis"
            pressed={operation.onFolderClash === 'rename'}
            onClick={() => onFolderChoice('rename')}
          />
        </ClashGroup>
      )}
      {clashes.length > 1 ? (
        <ClashGroup title="Untuk semua berkas bentrok" notes={[]}>
          <Choice
            label="Timpa"
            onClick={() => next((_id, canOverwrite) => (canOverwrite ? 'overwrite' : 'rename'))}
          />
          <Choice label="Nama otomatis" onClick={() => next(() => 'rename')} />
        </ClashGroup>
      ) : null}
      {clashes.map((clash) => {
        const outcome =
          clash.renamedTo !== null
            ? `→ menjadi ${clash.renamedTo}`
            : clash.choice === 'overwrite'
              ? '→ berkas tujuan diganti; riwayatnya tetap tersimpan'
              : clash.canOverwrite
                ? `Dipindahkan dari ${clash.from}`
                : '';
        const pick = (choice: ClFileClashChoice) =>
          next((id) => (id === clash.fileId ? choice : chosen[id]));
        return (
          <ClashGroup
            key={clash.fileId}
            title={`${clash.to} sudah ada`}
            notes={[outcome, clash.reason].filter((note) => note !== '')}
          >
            <Choice
              label="Timpa"
              pressed={chosen[clash.fileId] === 'overwrite'}
              disabled={!clash.canOverwrite}
              onClick={() => pick('overwrite')}
            />
            <Choice
              label="Nama otomatis"
              pressed={chosen[clash.fileId] === 'rename'}
              onClick={() => pick('rename')}
            />
          </ClashGroup>
        );
      })}
    </>
  );
}

/** Dampak operasi seperti yang dihitung server (spek 2026-12-04 §7.2), beserta pilihan bentroknya. */
export function OperationPreview({
  preview,
  operation,
  area,
  path,
  emptyFolder,
  added,
  onFolderChoice,
  onFileChoice,
}: OperationPreviewProps) {
  const { blockers, unresolved, removed, moves, overwritten, scripts, firmwares } = preview;
  const settled = blockers.length === 0 && unresolved === 0;
  const moveLines = moves.map(
    (move) =>
      `${move.from} → ${move.to}${move.fromArea === move.toArea ? '' : ` (${AREA_LABELS[move.toArea]})`}`,
  );
  if (settled && emptyFolder && operation.type === 'move') {
    const destination = preview.folderClash?.renamedTo ?? operation.toPath;
    const suffix = operation.toArea === area ? '' : ` (${AREA_LABELS[operation.toArea]})`;
    moveLines.push(`${path} → ${destination} (folder kosong)${suffix}`);
  }
  const toRouter = (from: string) =>
    moves.some(
      (move) =>
        move.fromArea === 'computer' &&
        move.toArea === 'router' &&
        pathKey(move.from) === pathKey(from),
    );
  const noImpact =
    settled &&
    [scripts, firmwares, preview.routerWork, preview.warnings, overwritten].every(
      (list) => list.length === 0,
    );

  return (
    <div className="space-y-4">
      {blockers.length === 0 ? null : (
        <Alert color="destructive">
          <AlertTitle>Tidak bisa diterapkan</AlertTitle>
          <AlertDescription>
            <Lines items={blockers} />
          </AlertDescription>
        </Alert>
      )}
      <Clashes
        preview={preview}
        operation={operation}
        onFolderChoice={onFolderChoice}
        onFileChoice={onFileChoice}
      />
      {unresolved === 0 ? null : (
        <p className="text-muted-foreground">
          Pilih penyelesaian tiap nama bentrok untuk melihat perubahannya.
        </p>
      )}
      {operation.type === 'delete' && settled ? (
        removed.length > 0 ? (
          <Section title="Akan dihapus">
            <Lines items={removed.map((item) => item.path)} />
            <p className="text-muted-foreground">{DELETE_NOTE}</p>
          </Section>
        ) : (
          <Section title="Folder kosong">
            <Lines items={[path]} />
          </Section>
        )
      ) : null}
      {moveLines.length === 0 ? null : (
        <Section title="Lama → baru">
          <Lines items={moveLines} />
        </Section>
      )}
      {settled && added.length > 0 ? (
        <Section title="Folder baru">
          <Lines items={added.map((item) => `${item.path} (${AREA_LABELS[item.area]})`)} />
        </Section>
      ) : null}
      {overwritten.length === 0 ? null : (
        <Section title="Akan ditimpa">
          <Lines
            items={overwritten.map(
              (item) =>
                `${item.path}: diganti berkas yang dipindah; riwayat lamanya tetap tersimpan`,
            )}
          />
        </Section>
      )}
      {scripts.length === 0 ? null : (
        <Section title="Rujukan di skrip diperbaiki otomatis">
          <ul className="space-y-2">
            {scripts.map((script) => (
              <li key={script.path} className="space-y-1">
                <span className="font-medium break-all">{script.path}</span>
                <ul className="space-y-1">
                  {script.lines.map((line) => (
                    <li key={line.line} className="rounded-md bg-muted p-2 text-xs">
                      <span className="block text-muted-foreground">{`Baris ${line.line}`}</span>
                      <del className="block break-all text-muted-foreground">
                        <code>{line.before}</code>
                      </del>
                      <ins className="block break-all no-underline">
                        <code>{line.after}</code>
                      </ins>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {firmwares.length === 0 ? null : (
        <Section title="Firmware terdampak">
          <Lines
            items={firmwares.map((firmware) => {
              if (firmware.to !== null) {
                return `${firmware.label}: ${firmware.from} → ${firmware.to}`;
              }
              return toRouter(firmware.from)
                ? `${firmware.label}: skrip dikosongkan karena pindah ke Router jump`
                : `${firmware.label}: skrip dikosongkan`;
            })}
          />
        </Section>
      )}
      {preview.warnings.length === 0 ? null : (
        <Alert color="warning">
          <AlertTitle>Peringatan</AlertTitle>
          <AlertDescription>
            <Lines items={preview.warnings} />
          </AlertDescription>
        </Alert>
      )}
      {preview.routerWork.length === 0 ? null : (
        <Section title="Kerjakan di router">
          <Lines items={preview.routerWork.map(routerChangeText)} />
        </Section>
      )}
      {noImpact ? <p className="text-muted-foreground">{NO_IMPACT}</p> : null}
    </div>
  );
}
