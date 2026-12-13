import { analyzeScript, scriptIssues } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { filesQueryOptions } from '../queries';

export interface ScriptWarningsProps {
  /** Jalur skrip yang sedang ditulis (boleh belum lengkap). */
  path: string;
  /** Isi editor saat ini. */
  text: string;
}

/**
 * Ringkasan baca-saja untuk skrip yang belum disimpan (dialog skrip baru): placeholder yang dipakai, berkas
 * `/temp/<jalur>` yang dirujuk beserta ada atau tidaknya di bundel, dan peringatan dari fungsi yang sama dengan validasi
 * terbit. Tanpa tautan dan tombol: mengunggah berkas router tetap lewat editor skrip atau halaman Berkas.
 */
export function ScriptWarnings({ path, text }: ScriptWarningsProps) {
  const files = useQuery(filesQueryOptions());
  const analysis = useMemo(() => analyzeScript(text), [text]);
  // Rujukan /temp/<jalur> dicocokkan dengan jalur lengkap berkas router (seperti validasi server).
  const routerPaths = useMemo(
    () =>
      new Set(
        (files.data ?? [])
          .filter((file) => !file.removed && file.role === 'router')
          .map((file) => file.path),
      ),
    [files.data],
  );
  // Daftar berkas belum termuat: jangan menuduh semua rujukan /temp hilang.
  const issues = scriptIssues(path, analysis, routerPaths).filter(
    (issue) => files.data !== undefined || issue.code !== 'TEMP_REF_MISSING',
  );

  return (
    <section
      aria-label="Peringatan dan rujukan skrip"
      className="space-y-3 rounded-md border bg-muted/30 p-3 text-sm"
    >
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">Placeholder</p>
        {analysis.placeholders.length === 0 ? (
          <p className="text-muted-foreground">Tidak memakai placeholder.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {analysis.placeholders.map((item) => (
              <li key={item.name}>
                <Badge variant="soft" color={item.known ? 'info' : 'destructive'}>
                  {item.known ? `{${item.name}}` : `{${item.name}} tidak dikenal`}
                </Badge>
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
          <ul className="space-y-1">
            {analysis.tempRefs.map((name) => {
              const existing = routerPaths.has(name);
              return (
                <li key={name} className="flex flex-wrap items-center gap-2">
                  <code className="text-xs">{`/temp/${name}`}</code>
                  {existing ? (
                    <span className="text-success-text">{`Ada: ${name}`}</span>
                  ) : files.data === undefined ? (
                    <span className="text-muted-foreground">Memeriksa bundel…</span>
                  ) : (
                    <span className="text-warning-text">Belum ada di bundel</span>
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
    </section>
  );
}
