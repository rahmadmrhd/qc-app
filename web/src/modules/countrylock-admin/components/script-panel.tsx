import type { ClFileDto } from '@shared/contract';
import {
  analyzeScript,
  type ClIssue,
  driversOfScript,
  NOT_IN_BUNDLE_CODE,
  scriptIssues,
  sendableIssues,
} from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { baseNameOf, folderOf } from '../lib/file-tree';
import { draftQueryOptions, filesQueryOptions, useAfterUpload } from '../queries';
import { BinaryUploadDialog } from './binary-upload';
import { UploadDialog, type UploadRequest } from './upload-dialog';

/**
 * Temuan yang bisa dihitung langsung dari isi skrip (`scriptIssues` dan `sendableIssues`). Untuk jenis-jenis ini yang menentukan adalah isi
 * editor yang BELUM disimpan, jadi temuan server berkode sama diabaikan: ia dihitung dari revisi tersimpan dan bisa basi
 * (mis. sesaat setelah Simpan, sebelum draf dimuat ulang).
 */
const LIVE_CODES: ReadonlySet<string> = new Set([
  'SCRIPT_HIDDEN_CHAR',
  'PLACEHOLDER_UNKNOWN',
  'TEMP_REF_MISSING',
  'ARP_FLUSH_GLOBAL',
  'SCRIPT_NOT_SENDABLE',
]);

export interface ScriptPanelProps {
  /** Jalur skrip yang sedang dibuka (berkas role skrip). */
  path: string;
  /** Isi editor saat ini, termasuk yang belum disimpan. */
  text: string;
  /** Boleh mengunggah/mengganti berkas router (`countrylock: edit`). */
  canEdit: boolean;
}

/**
 * Panel di bawah editor skrip: placeholder yang dipakai (yang tak dikenal ditandai), berkas `/temp/<jalur>` yang dirujuk
 * beserta statusnya di bundel (ada = tautan + Ganti; belum ada = Unggah), dan peringatan/galat untuk berkas ini. Dihitung
 * langsung dari teks editor lewat fungsi yang sama dengan validasi terbit, digabung dengan temuan server berjalur sama
 * dari draf bundel tanpa duplikat. Draf yang belum termuat atau gagal = hanya temuan langsung.
 */
export function ScriptPanel({ path, text, canEdit }: ScriptPanelProps) {
  const files = useQuery(filesQueryOptions());
  const draft = useQuery(draftQueryOptions());
  const afterUpload = useAfterUpload();
  const [uploadRequest, setUploadRequest] = useState<UploadRequest | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<ClFileDto | null>(null);

  const analysis = useMemo(() => analyzeScript(text), [text]);
  // Rujukan /temp/<jalur> dicocokkan dengan jalur lengkap berkas router (seperti validasi server).
  const routerByPath = useMemo(() => {
    const map = new Map<string, ClFileDto>();
    for (const file of files.data ?? []) {
      if (!file.removed && file.role === 'router') map.set(file.path, file);
    }
    return map;
  }, [files.data]);

  const issues = useMemo(() => {
    // Daftar berkas belum termuat: jangan menuduh semua rujukan /temp hilang.
    const live = scriptIssues(path, analysis, new Set(routerByPath.keys())).filter(
      (issue) => files.data !== undefined || issue.code !== 'TEMP_REF_MISSING',
    );
    // Cara inject diketahui dari draf (profil Merk firmware yang memakai skrip ini); skrip lain tidak diperiksa.
    const unsendable = sendableIssues(path, text, driversOfScript(draft.data?.scriptDrivers, path));
    const fromServer = (draft.data?.issues ?? []).filter(
      (issue) => issue.path === path && !LIVE_CODES.has(issue.code),
    );
    const seen = new Set<string>();
    const merged: ClIssue[] = [];
    // Skrip yang tidak ikut bundel tak menahan Terbitkan (spek 2026-12-05 §5.8): temuan langsungnya hanya peringatan.
    const outside = fromServer.some((issue) => issue.code === NOT_IN_BUNDLE_CODE);
    const fromText = [...live, ...unsendable].map(
      (issue): ClIssue => (outside ? { ...issue, severity: 'warning' } : issue),
    );
    for (const issue of [...fromText, ...fromServer]) {
      const key = `${issue.code}\u0000${issue.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(issue);
    }
    return merged.sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'));
  }, [path, text, analysis, routerByPath, files.data, draft.data]);

  return (
    <section
      aria-label="Rujukan dan peringatan skrip"
      className="space-y-3 rounded-md border bg-muted/30 p-3 text-sm"
    >
      <p className="font-medium">Yang dirujuk skrip ini</p>
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">Placeholder</p>
        {analysis.placeholders.length === 0 ? (
          <p className="text-muted-foreground">Tidak memakai placeholder.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {analysis.placeholders.map((item) => (
              <li key={item.name}>
                {item.known ? (
                  <Badge variant="soft" color="info">{`{${item.name}}`}</Badge>
                ) : (
                  <Badge variant="soft" color="destructive">
                    {`{${item.name}} tidak dikenal`}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          Berkas router yang dirujuk (dikirim ke folder transfer /temp di router jump)
        </p>
        {analysis.tempRefs.length === 0 ? (
          <p className="text-muted-foreground">Tidak merujuk berkas /temp.</p>
        ) : (
          <ul className="space-y-1.5">
            {analysis.tempRefs.map((name) => {
              const existing = routerByPath.get(name);
              return (
                <li key={name} className="flex flex-wrap items-center gap-2">
                  <code className="text-xs">{`/temp/${name}`}</code>
                  {existing === undefined ? (
                    files.data === undefined ? (
                      <span className="text-muted-foreground">Memeriksa bundel…</span>
                    ) : (
                      <>
                        <span className="text-warning-text">Belum ada di bundel</span>
                        {canEdit ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            color="primary"
                            aria-label={`Unggah ${name}`}
                            onClick={() =>
                              setUploadRequest({
                                area: 'router',
                                folder: folderOf(name),
                                suggestedName: baseNameOf(name),
                              })
                            }
                          >
                            Unggah
                          </Button>
                        ) : null}
                      </>
                    )
                  ) : (
                    <>
                      <Link
                        to="/countrylock/files/$fileId"
                        params={{ fileId: existing.id }}
                        className="text-success-text underline"
                      >
                        {`Ada: ${existing.path}`}
                      </Link>
                      {canEdit && existing.kind === 'binary' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          color="secondary"
                          aria-label={`Ganti ${name}`}
                          onClick={() => setReplaceTarget(existing)}
                        >
                          Ganti
                        </Button>
                      ) : null}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {issues.length === 0 ? null : (
        <ul className="space-y-2" aria-label="Peringatan skrip">
          {issues.map((issue) => (
            <li key={`${issue.code}\u0000${issue.message}`}>
              <Alert color={issue.severity === 'error' ? 'destructive' : 'warning'}>
                <AlertDescription>{issue.message}</AlertDescription>
              </Alert>
            </li>
          ))}
        </ul>
      )}
      <UploadDialog request={uploadRequest} onClose={() => setUploadRequest(null)} />
      <BinaryUploadDialog
        open={replaceTarget !== null}
        onOpenChange={(next) => {
          if (!next) setReplaceTarget(null);
        }}
        target={replaceTarget}
        onUploaded={afterUpload}
      />
    </section>
  );
}
