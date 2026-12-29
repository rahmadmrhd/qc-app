import { createFileRoute, useBlocker } from '@tanstack/react-router';
import { type FormEvent, useCallback, useMemo, useRef, useState } from 'react';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { ImportStepper } from '@/components/import/import-stepper';
import { FormPage } from '@/components/page/form-page';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { leaveBlocker } from '@/lib/leave-blocker';
import { businessUnitOptionsQueryOptions } from '@/modules/access/queries';
import { ImportColumnsStep } from '@/modules/arrival/components/import-columns-step';
import { ImportEntryStep } from '@/modules/arrival/components/import-entry-step';
import {
  type ColumnRole,
  extractArrivalRows,
  guessColumns,
  mappingProblem,
} from '@/modules/arrival/lib/column-guess';
import { fetchSheetFile, sheetErrorText } from '@/modules/arrival/lib/fetch-sheet';
import {
  applyHeaderMode,
  looksHeaderless,
  type ParsedSheet,
  readSheetWithNames,
} from '@/modules/arrival/lib/read-sheet';
import { requirePermission } from '@/modules/auth/permissions';
import { brandsQueryOptions } from '@/modules/brand/queries';

export const Route = createFileRoute('/_app/serial/barang-masuk/import')({
  staticData: { crumb: 'Impor' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'arrival', 'edit'),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(brandsQueryOptions()),
      context.queryClient.ensureQueryData(businessUnitOptionsQueryOptions()),
    ]),
  component: ImportArrivalPage,
});

const STEP1_FORM_ID = 'arrival-import-columns-form';
const LEAVE_MESSAGE =
  'Impor Barang Masuk belum disimpan. Bila Anda keluar sekarang, progres dan isian yang sudah dibuat akan hilang. Tetap keluar?';

const STEPS = ['File dan kolom', 'Data entry dan tipe'];

function ImportArrivalPage() {
  const stack = useStackNavigation();
  const [step, setStep] = useState<1 | 2>(1);
  const [fileName, setFileName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [tabNames, setTabNames] = useState<string[]>([]);
  const [rawSheet, setRawSheet] = useState<ParsedSheet | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const [roles, setRoles] = useState<ColumnRole[]>([]);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);

  const sheet = useMemo(
    () => (rawSheet ? applyHeaderMode(rawSheet, hasHeader) : null),
    [rawSheet, hasHeader],
  );

  // Penjaga keluar halaman untuk kedua langkah (file sudah dibaca atau sedang di langkah 2/mengimpor).
  const guardRef = useRef(false);
  const step1Dirty = step === 1 && sheet !== null;
  if (step === 1) guardRef.current = step1Dirty;
  useUnsavedChanges(step1Dirty);

  const handleStep2Guard = useCallback((blocked: boolean) => {
    guardRef.current = blocked;
  }, []);

  useBlocker({
    shouldBlockFn: leaveBlocker(() => guardRef.current && !window.confirm(LEAVE_MESSAGE)),
    enableBeforeUnload: () => guardRef.current,
  });

  const canNext = useMemo(() => {
    if (!sheet || reading) return false;
    if (mappingProblem(roles) !== null) return false;
    return extractArrivalRows(sheet, roles).rows.length > 0;
  }, [sheet, reading, roles]);

  async function load(source: () => Promise<File>, tab?: string) {
    setReading(true);
    setReadError(null);
    try {
      const next = await source();
      const { sheet: parsed, sheetNames } = await readSheetWithNames(next, tab);
      setFile(next);
      setTabNames(sheetNames);
      setFileName(next.name);
      const withHeader = !looksHeaderless(parsed);
      setRawSheet(parsed);
      setHasHeader(withHeader);
      setRoles(withHeader ? guessColumns(parsed.header) : parsed.header.map(() => 'ignore'));
    } catch (error) {
      setReadError(sheetErrorText(error));
    } finally {
      setReading(false);
    }
  }

  // Tanpa header peran kolom tidak ditebak (user memilih); dengan header ditebak dari nama kolom.
  function handleHasHeaderChange(next: boolean) {
    if (!rawSheet) return;
    setHasHeader(next);
    setRoles(
      next ? guessColumns(rawSheet.header) : rawSheet.header.map((): ColumnRole => 'ignore'),
    );
  }

  function handleStep1Submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canNext) setStep(2);
  }

  const cancelToList = () => stack.pop({ to: '/serial/barang-masuk' });

  if (step === 2 && sheet) {
    return (
      <ImportEntryStep
        fileName={fileName}
        sheet={sheet}
        roles={roles}
        stepper={<ImportStepper labels={STEPS} step={2} />}
        onBack={() => setStep(1)}
        onCancel={cancelToList}
        onGuardChange={handleStep2Guard}
      />
    );
  }

  return (
    <FormPage
      formId={STEP1_FORM_ID}
      title="Impor Barang Masuk"
      onCancel={cancelToList}
      submitLabel="Lanjut"
      submitDisabled={!canNext}
    >
      <form id={STEP1_FORM_ID} onSubmit={handleStep1Submit} className="space-y-4">
        <ImportStepper labels={STEPS} step={1} />
        <ImportColumnsStep
          fileName={fileName}
          sheet={sheet}
          roles={roles}
          reading={reading}
          readError={readError}
          onFilePick={(picked) => void load(async () => picked)}
          onLink={(url) => void load(() => fetchSheetFile(url))}
          tabNames={tabNames}
          onTabChange={(tab) => {
            if (file) void load(async () => file, tab);
          }}
          hasHeader={hasHeader}
          onHasHeaderChange={handleHasHeaderChange}
          onRolesChange={setRoles}
          onNext={() => setStep(2)}
          hideNextButton
        />
      </form>
    </FormPage>
  );
}
