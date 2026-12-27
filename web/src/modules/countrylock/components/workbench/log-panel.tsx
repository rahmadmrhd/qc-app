// Isi tab "Log" panel bawah: baris log gabungan (`mergeDeviceLogs`), hanya-baca, menggulir otomatis ke bawah setiap
// baris bertambah (pola `InjectProgressDialog` lama, komponen itu dihapus Task 9).

import { useEffect, useRef } from 'react';
import type { LogKind } from '../../lib/device-records';
import { type LogLine, logKind } from './merge-logs';

const KIND_CLASS: Record<LogKind, string> = {
  error: 'text-destructive-text',
  warning: 'text-warning-text',
  success: 'text-success-text',
  info: 'text-info-text',
};

export function LogPanel({
  lines,
  label = 'Log perangkat',
  empty = 'Belum ada log.',
  colored = false,
}: {
  lines: readonly LogLine[];
  label?: string;
  empty?: string;
  /** Warnai tiap baris menurut jenisnya (tab Log); log SSH mentah tidak. */
  colored?: boolean;
}) {
  const logRef = useRef<HTMLPreElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: menggulir ke bawah setiap baris log bertambah
  useEffect(() => {
    const element = logRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lines.length]);

  if (lines.length === 0) {
    return <p className="p-3 text-sm text-muted-foreground">{empty}</p>;
  }

  return (
    <pre
      ref={logRef}
      role="log"
      aria-label={label}
      className="h-full min-h-0 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap break-all"
    >
      {lines.map((line, index) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: log hanya bertambah; baris dapat sama persis
          key={index}
          className={colored ? KIND_CLASS[line.kind ?? logKind(line.text)] : undefined}
        >
          [{line.time}] {line.source}: {line.text}
        </div>
      ))}
    </pre>
  );
}
