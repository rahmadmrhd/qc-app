import type { ImportClResult } from '@shared/contract';
import { CL_TEXT_MAX_BYTES } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { ActionButton } from '@/components/action-button';
import { formatBytes } from '@/components/file-dialog/accept';
import { FilePicker } from '@/components/file-dialog/file-picker';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeError } from '@/lib/api/describe-error';
import {
  type LegacyScriptFile,
  parseLegacyConfig,
  validateNetwork,
  withNetwork,
} from '../lib/parse-legacy-config';
import { mergeImportResults, splitImport } from '../lib/split-import';
import { filesQueryOptions, foldersQueryOptions, useRunImport } from '../queries';
import { BrandField } from './brand-field';

const FORM_ID = 'cl-import-form';

/** Satu kali memilih skrip (satu folder lama); pilihan berikutnya menjadi kelompok baru, bukan mengganti. */
interface ScriptGroup {
  id: number;
  files: LegacyScriptFile[];
}

/** `config.QC` lama berukuran beberapa KB; batas ini hanya pelindung terhadap salah pilih berkas. */
const CONFIG_MAX_BYTES = 512 * 1024;

function tooBigMessage(name: string, size: number, limit: number): string {
  return `${name} (${formatBytes(size)}) melebihi batas ${formatBytes(limit)}; dilewati tanpa dibaca`;
}

interface Message {
  path?: string | undefined;
  text: string;
}

/** Daftar pesan tanpa id; urutannya tak pernah berubah selama satu hasil baca. */
function MessageList({ items }: { items: readonly Message[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: teks pesan tak unik dan daftar statis per hasil baca.
        <li key={index}>
          {item.path ? <code className="mr-1 text-xs">{item.path}</code> : null}
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

export interface ImportPageProps {
  onCancel: () => void;
}

/**
 * Impor sekali pakai dari aplikasi Country Lock lama (`FormPage`): admin memilih `config.QC` dan berkas skrip lama; web
 * memetakannya ke draf (pengaturan, skrip, firmware), menampilkan masalah dan nama yang disesuaikan (impor ditahan
 * selama ada nama yang tak dapat disesuaikan) sebelum mengirim, lalu mengirim bertahap
 * (`splitImport`: batas ukuran server). Impor idempoten: mengulang tidak menimpa berkas yang isinya sudah ada.
 */
export function ImportPage({ onCancel }: ImportPageProps) {
  const runImport = useRunImport();
  const [configText, setConfigText] = useState<string | null>(null);
  const [configName, setConfigName] = useState('');
  const [groups, setGroups] = useState<ScriptGroup[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const nextGroupId = useRef(1);
  const scripts = useMemo(() => groups.flatMap((group) => group.files), [groups]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [report, setReport] = useState<ImportClResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // Config.QC lama hanya mengenal dua driver tetap: identitas Merk (Data Item) tiap driver dipilih admin (Fase 1b).
  const [mikrotikBrand, setMikrotikBrand] = useState<string | null>(null);
  const [ubiquitiBrand, setUbiquitiBrand] = useState<string | null>(null);
  const brandsReady = mikrotikBrand !== null && ubiquitiBrand !== null;
  const sameBrand = brandsReady && mikrotikBrand === ubiquitiBrand;
  // Berkas draf yang sudah ada menentukan nama mana yang baru (dan karena itu harus disesuaikan).
  const files = useQuery(filesQueryOptions());
  const existing = useMemo(
    () => new Set((files.data ?? []).filter((file) => !file.removed).map((file) => file.path)),
    [files.data],
  );
  // Folder tersimpan menentukan sisa tempat (batas jumlah folder).
  const folders = useQuery(foldersQueryOptions());
  const parsed = useMemo(
    () =>
      configText === null
        ? null
        : parseLegacyConfig(
            configText,
            scripts,
            { mikrotik: mikrotikBrand ?? '', ubiquiti: ubiquitiBrand ?? '' },
            existing,
            folders.data,
          ),
    [configText, scripts, mikrotikBrand, ubiquitiBrand, existing, folders.data],
  );
  const request = parsed?.request ?? null;
  // Sesudah ada laporan, draf sudah memuat hasil impor ini: penyesuaian nama tak lagi dihitung ulang untuk ditampilkan.
  const names = report === null ? parsed : null;
  const held =
    files.data === undefined || folders.data === undefined || (parsed?.blockers.length ?? 0) > 0;
  // Jaringan komputer tidak ada di config.QC dan tidak ditebak: admin wajib mengisinya (keputusan pemilik 2026-11-28).
  const [computerIp, setComputerIp] = useState('');
  const [prefix, setPrefix] = useState('');
  const networkCheck = validateNetwork({ computerIp, prefix });
  useUnsavedChanges(
    // Impor yang gagal di tengah mengisi laporan sebagian: pilihannya masih dibutuhkan untuk melanjutkan.
    (report === null || failure !== null) &&
      (configText !== null || groups.length > 0 || computerIp !== '' || prefix !== ''),
  );

  const pickConfig = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setReport(null);
    setFailure(null);
    if (file.size > CONFIG_MAX_BYTES) {
      setRejected((previous) => [
        ...previous,
        tooBigMessage('config.QC', file.size, CONFIG_MAX_BYTES),
      ]);
      return;
    }
    setConfigName(file.name);
    setConfigText(await file.text());
  };
  const pickScripts = async (files: File[]) => {
    setReport(null);
    setFailure(null);
    const accepted = files.filter((file) => file.size <= CL_TEXT_MAX_BYTES);
    setRejected(
      files
        .filter((file) => file.size > CL_TEXT_MAX_BYTES)
        .map((file) => tooBigMessage(file.name, file.size, CL_TEXT_MAX_BYTES)),
    );
    if (accepted.length === 0) return;
    const read = await Promise.all(
      accepted.map(async (file) => ({
        path: file.name,
        text: await file.text(),
        head: new Uint8Array(await file.slice(0, 64).arrayBuffer()),
      })),
    );
    // Pilihan berikutnya MENAMBAH: dialog berkas hanya dapat memilih satu folder sekali jalan.
    setGroups((previous) => [...previous, { id: nextGroupId.current++, files: read }]);
  };
  const removeFile = (groupId: number, path: string) =>
    setGroups((previous) =>
      previous
        .map((group) =>
          group.id === groupId
            ? { ...group, files: group.files.filter((file) => file.path !== path) }
            : group,
        )
        .filter((group) => group.files.length > 0),
    );
  const removeGroup = (groupId: number) =>
    setGroups((previous) => previous.filter((group) => group.id !== groupId));

  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const script of request?.scripts ?? []) {
      const folder = script.path.split('/')[0] ?? '';
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [request]);

  const submit = async () => {
    if (!request || !networkCheck.ok || !brandsReady || sameBrand || held || busy) return;
    const parts = splitImport(withNetwork(request, networkCheck.network));
    setBusy(true);
    setFailure(null);
    setReport(null);
    const results: ImportClResult[] = [];
    try {
      for (const [index, part] of parts.entries()) {
        setProgress(`Mengimpor bagian ${index + 1} dari ${parts.length}…`);
        results.push(await runImport.mutateAsync(part));
      }
      setReport(mergeImportResults(results));
      toast.success('Impor selesai');
    } catch (error) {
      const done = results.length;
      toast.error(describeError(error));
      setFailure(
        `${describeError(error)}${
          done > 0
            ? ` (${done} dari ${parts.length} bagian sudah masuk; impor aman diulang, berkas yang sama dilewati)`
            : ''
        }`,
      );
      if (done > 0) setReport(mergeImportResults(results));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <FormPage
      formId={FORM_ID}
      title="Impor dari aplikasi lama"
      onCancel={onCancel}
      submitting={busy}
      busyText="Mengimpor…"
      submitLabel="Impor"
      submitDisabled={
        request === null || !networkCheck.ok || !brandsReady || sameBrand || held || report !== null
      }
    >
      <form
        id={FORM_ID}
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Alert color="info">
          <AlertDescription>
            Impor sekali pakai: membuat draf (pengaturan router dengan profil per Merk, skrip, dan
            firmware) dari <code>config.QC</code> dan berkas skrip aplikasi lama. Sesudahnya periksa
            Pengaturan Router lalu terbitkan bundel.
          </AlertDescription>
        </Alert>

        <FormSection title="1. Berkas config.QC" columns={1}>
          <div className="flex flex-wrap items-center gap-3">
            <FilePicker anyType onFiles={(files) => void pickConfig(files)} accept={[]}>
              Pilih config.QC
            </FilePicker>
            <span className="text-sm text-muted-foreground">
              {configName === '' ? 'Belum dipilih' : configName}
            </span>
          </div>
        </FormSection>

        <FormSection title="2. Berkas skrip" columns={1}>
          <div className="flex flex-wrap items-center gap-3">
            <FilePicker anyType multiple onFiles={(files) => void pickScripts(files)} accept={[]}>
              Pilih skrip (boleh banyak)
            </FilePicker>
            <span className="text-sm text-muted-foreground">
              {scripts.length === 0 ? 'Belum dipilih' : `${scripts.length} berkas dipilih`}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Dialog berkas hanya dapat memilih satu folder sekali jalan. Pilih berkas folder pertama
            (mis. MIKROTIK), lalu pilih lagi untuk folder berikutnya (mis. UBIQUITI): pilihan baru
            MENAMBAH, tidak mengganti. Berkas yang tidak dirujuk firmware di config.QC dilewati.
          </p>
          {groups.map((group, index) => (
            <div key={group.id} className="rounded-md border p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{`Pilihan ${index + 1}`}</span>
                <Button
                  type="button"
                  variant="ghost"
                  color="destructive"
                  size="sm"
                  onClick={() => removeGroup(group.id)}
                >
                  {`Hapus Pilihan ${index + 1}`}
                </Button>
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {group.files.map((file) => (
                  <li
                    key={file.path}
                    className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs"
                  >
                    {file.path}
                    <button
                      type="button"
                      aria-label={`Hapus skrip ${file.path}`}
                      className="touch:size-11 inline-flex size-5 items-center justify-center rounded hover:bg-background"
                      onClick={() => removeFile(group.id, file.path)}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </FormSection>

        <FormSection title="3. Merk untuk tiap driver" columns={2}>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            config.QC lama hanya mengenal Mikrotik dan Ubiquiti. Pilih Merk di Data Item yang
            dipakai untuk masing-masing; keduanya wajib dan tidak boleh sama.
          </p>
          <BrandField
            id="cl-import-brand-mikrotik"
            label="Merk untuk Mikrotik"
            required
            value={mikrotikBrand}
            onChange={setMikrotikBrand}
            {...(ubiquitiBrand === null ? {} : { exclude: new Set([ubiquitiBrand]) })}
          />
          <BrandField
            id="cl-import-brand-ubiquiti"
            label="Merk untuk Ubiquiti"
            required
            value={ubiquitiBrand}
            onChange={setUbiquitiBrand}
            {...(mikrotikBrand === null ? {} : { exclude: new Set([mikrotikBrand]) })}
          />
        </FormSection>

        <FormSection title="4. Jaringan komputer" columns={2}>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Alamat komputer operator tidak tercatat di config.QC lama, jadi tidak ada nilai awal:
            isi sendiri (alamat IPv4 komputer di segmen yang sama dengan router jump, dan panjang
            prefix jaringannya). Dapat diubah lagi di Pengaturan Router.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="cl-import-computer-ip" required>
              IP komputer
            </Label>
            <Input
              id="cl-import-computer-ip"
              aria-required="true"
              value={computerIp}
              autoComplete="off"
              inputMode="decimal"
              aria-invalid={computerIp !== '' && !networkCheck.ok && networkCheck.ipError !== null}
              onChange={(event) => setComputerIp(event.target.value)}
            />
            {computerIp !== '' && !networkCheck.ok && networkCheck.ipError ? (
              <p className="text-xs text-destructive-text">{networkCheck.ipError}</p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cl-import-prefix" required>
              Panjang prefix jaringan
            </Label>
            <Input
              id="cl-import-prefix"
              aria-required="true"
              value={prefix}
              autoComplete="off"
              inputMode="numeric"
              aria-invalid={prefix !== '' && !networkCheck.ok && networkCheck.prefixError !== null}
              onChange={(event) => setPrefix(event.target.value)}
            />
            {prefix !== '' && !networkCheck.ok && networkCheck.prefixError ? (
              <p className="text-xs text-destructive-text">{networkCheck.prefixError}</p>
            ) : null}
          </div>
        </FormSection>

        {rejected.length > 0 ? (
          <Alert color="warning">
            <AlertDescription>
              <MessageList items={rejected.map((text) => ({ text }))} />
            </AlertDescription>
          </Alert>
        ) : null}

        {files.isLoadingError || folders.isLoadingError ? (
          <Alert color="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-2">
              Daftar berkas draf tidak dapat dimuat, jadi impor belum bisa dijalankan.
              <ActionButton
                action="refresh"
                label="Coba lagi"
                onClick={() => {
                  void files.refetch();
                  void folders.refetch();
                }}
              />
            </AlertDescription>
          </Alert>
        ) : null}

        {parsed ? (
          <FormSection title="Hasil pembacaan" columns={1}>
            {request ? (
              <p className="text-sm">
                {request.firmwares.length} firmware, {request.scripts.length} skrip siap diimpor.
              </p>
            ) : null}
            {folderCounts.length > 1 ? (
              <ul className="text-xs text-muted-foreground">
                {folderCounts.map(([folder, count]) => (
                  <li key={folder}>{`${folder}: ${count} skrip`}</li>
                ))}
              </ul>
            ) : null}
            {names && names.blockers.length > 0 ? (
              <Alert color="destructive">
                <AlertDescription>
                  <p className="font-medium">
                    Impor ditahan sampai hal ini dibereskan di config.QC atau di draf:
                  </p>
                  <MessageList items={names.blockers.map((text) => ({ text }))} />
                </AlertDescription>
              </Alert>
            ) : null}
            {names && names.renames.length > 0 ? (
              <Alert color="info">
                <AlertDescription>
                  <p className="font-medium">
                    Nama berikut disesuaikan (hanya huruf, angka, titik, _ dan -):
                  </p>
                  <MessageList
                    items={names.renames.map(({ from, to }) => ({ text: `${from} → ${to}` }))}
                  />
                </AlertDescription>
              </Alert>
            ) : null}
            {parsed.problems.length > 0 ? (
              <Alert color={request ? 'warning' : 'destructive'}>
                <AlertDescription>
                  <MessageList items={parsed.problems.map((text) => ({ text }))} />
                </AlertDescription>
              </Alert>
            ) : null}
            {parsed.notes.length > 0 ? (
              <Alert color="info">
                <AlertDescription>
                  <MessageList items={parsed.notes.map((text) => ({ text }))} />
                </AlertDescription>
              </Alert>
            ) : null}
          </FormSection>
        ) : null}

        {progress !== null ? <p className="text-sm text-muted-foreground">{progress}</p> : null}
        {failure !== null ? (
          <Alert color="destructive">
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        ) : null}
        {report ? (
          <FormSection title="Laporan impor" columns={1}>
            <Alert color="success">
              <AlertDescription>
                <p>
                  {report.filesCreated} berkas dibuat, {report.filesSkipped} dilewati,{' '}
                  {report.firmwaresLinked} firmware dikaitkan.
                </p>
              </AlertDescription>
            </Alert>
            {report.issues.length > 0 ? (
              <Alert color="warning">
                <AlertDescription>
                  <MessageList
                    items={report.issues.map((issue) => ({
                      path: issue.path,
                      text: issue.message,
                    }))}
                  />
                </AlertDescription>
              </Alert>
            ) : null}
          </FormSection>
        ) : null}
      </form>
    </FormPage>
  );
}
