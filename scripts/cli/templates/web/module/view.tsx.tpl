import type { {{dto}} } from '{{typesModule}}';
import { PageContent } from '@/components/page/page-container';
import { DetailList, ViewPage, ViewSection } from '@/components/page/view-page';
@@status: import { ActiveStatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';

export interface {{pascal}}ViewProps {
  /** `undefined` = {{label}} tidak ada (id salah atau tidak berhak melihatnya). */
  {{camel}}: {{dto}} | undefined;
  canEdit?: boolean;
  onBack: () => void;
  onEdit?: () => void;
}

export function {{pascal}}View({ {{camel}}, canEdit = false, onBack, onEdit }: {{pascal}}ViewProps) {
  if (!{{camel}}) {
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">{{Label}} tidak ditemukan</h1>
        <Button variant="outline" color="primary" onClick={onBack}>
          Kembali ke daftar {{label}}
        </Button>
      </PageContent>
    );
  }
  return (
    <ViewPage
      title={{{camel}}.name}
@@status:       badge={<ActiveStatusBadge status={{{camel}}.status} />}
      actionItems={[
        {
          id: 'edit',
          primary: true,
          action: 'edit',
          label: 'Ubah',
          hidden: !(canEdit && onEdit),
          onSelect: () => onEdit?.(),
        },
      ]}
      // Panel samping (`aside`): setelah model punya jenis audit (ActivityKind di shared/audit.ts), isi dengan
      // ViewMeta dan ActivityLog seperti web/src/modules/customer/components/customer-view.tsx. activity-wiring.test.ts
      // mewajibkan ActivityLog di setiap View yang memakai ViewMeta.
    >
      <ViewSection title="Identitas">
        <DetailList
          items={[
            { label: 'Nama', value: {{camel}}.name },
@@status:             { label: 'Status', value: <ActiveStatusBadge status={{{camel}}.status} /> },
          ]}
        />
      </ViewSection>
    </ViewPage>
  );
}
