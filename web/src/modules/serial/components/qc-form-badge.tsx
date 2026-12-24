import { Badge } from '@/components/ui/badge';
import { qcFormSummary, type StagingQcForm } from '../lib/qc-form';

/** Nama form + penanda Lolos/Tidak lolos satu baris (kolom/kartu "Form QC" dan dialog Ubah baris). */
export function QcFormBadge({ qcForm }: { qcForm: StagingQcForm }) {
  const summary = qcFormSummary(qcForm);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground" title={summary.name}>
        {summary.name}
      </span>
      <Badge variant="soft" color={summary.pass ? 'success' : 'destructive'}>
        {summary.verdictLabel}
      </Badge>
    </span>
  );
}
