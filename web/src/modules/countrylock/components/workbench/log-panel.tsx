// Isi tab "Log" panel bawah: baris log gabungan (`mergeDeviceLogs`), hanya-baca, menggulir otomatis ke bawah setiap
// baris bertambah (pola `InjectProgressDialog` lama, komponen itu dihapus Task 9).

import { useEffect, useRef } from 'react';
import type { LogLine } from './merge-logs';

export function LogPanel({
  lines,
  label = 'Log perangkat',
  empty = 'Belum ada log.',
}: {
  lines: readonly LogLine[];
  label?: string;
  empty?: string;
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
        // biome-ignore lint/suspicious/noArrayIndexKey: log hanya bertambah; baris dapat sama persis
        <div key={index}>
          [{line.time}] {line.source}: {line.text}
        </div>
      ))}
    </pre>
  );
}
