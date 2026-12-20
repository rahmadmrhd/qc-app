import type { QcFormDto } from '@shared/contract';
import { hasNote, passfailLabels, type QcFormField } from '@shared/qc-form';
import { type DataColumn, DataTable, LinkCell } from '@/components/data-table';
import { PageContent } from '@/components/page/page-container';
import { DetailList, ViewMeta, ViewPage, ViewSection } from '@/components/page/view-page';
import { DeletedBadge } from '@/components/soft-delete/deleted-badge';
import { DeletedBanner } from '@/components/soft-delete/deleted-banner';
import { ActiveStatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { ActivityLog } from '@/modules/activity/components/activity-log';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { fieldTypeLabel, indentedKeys } from '../lib/fields';

export interface QcFormViewProps {
  /** `undefined` = form tidak ada (id salah, atau terhapus bagi yang tak boleh melihatnya). */
  form: QcFormDto | undefined;
  /** `qcform: edit`: Ubah dan Aktifkan/Nonaktifkan. */
  canEdit?: boolean;
  /** `qcform: manage`: Hapus dan Pulihkan. */
  canManage?: boolean;
  /** Tipe menaut ke View item hanya bila pengguna berhak. */
  canOpenItem?: boolean;
  statusPending?: boolean;
  restorePending?: boolean;
  onBack: () => void;
  onEdit?: () => void;
  onToggleStatus?: () => void;
  onDelete?: () => void;
  onRestore?: () => void;
}

function optionsText(field: QcFormField): string {
  if (field.type === 'number') return field.unit;
  if (field.type === 'passfail') {
    const { yes, no } = passfailLabels(field);
    const note = hasNote(field) ? `; catatan: ${field.noteLabel?.trim() || 'Catatan'}` : '';
    return `${yes} / ${no}${note}`;
  }
  return field.options.join(', ');
}

/** Kolom tabel isian; isian di bawah sebuah section (`indented`) diberi indentasi, section sendiri tidak. */
function fieldColumns(indented: ReadonlySet<string>): DataColumn<QcFormField>[] {
  return [
    {
      id: 'label',
      header: 'Isian',
      mobile: 'title',
      cell: (field) => (
        <div className={indented.has(field.key) ? 'ml-5 border-l-2 border-muted pl-3' : undefined}>
          <span className={field.type === 'section' ? 'font-semibold' : undefined}>
            {field.label}
          </span>
          {field.help.trim() !== '' ? (
            <MarkdownView
              source={field.help}
              className="text-xs text-muted-foreground [&_p]:my-0.5"
            />
          ) : null}
        </div>
      ),
    },
    { id: 'type', header: 'Jenis', cell: (field) => fieldTypeLabel(field.type) },
    {
      id: 'required',
      header: 'Wajib',
      cell: (field) =>
        field.type === 'section' ? null : field.required ? (
          <Badge color="warning" variant="soft">
            Wajib
          </Badge>
        ) : (
          'Opsional'
        ),
    },
    {
      id: 'options',
      header: 'Pilihan / satuan',
      cell: optionsText,
    },
  ];
}

/** Teks peringatan hapus Template Form QC: memakai total semua Tipe hidup tertaut (`itemCount`), bukan hanya yang terlihat di BU pembaca. */
export function qcFormDeleteUsage(
  form: Pick<QcFormDto, 'items' | 'itemCount'>,
): string | undefined {
  const count = form.itemCount ?? form.items.length;
  return count > 0 ? `Dipakai ${count} Tipe; Tipe itu akan dilepas dari form ini` : undefined;
}

/** Halaman baca satu Template Form QC (kit `ViewPage`): ringkasan, tabel isian, dan Tipe terhubung. */
export function QcFormView({
  form,
  canEdit = false,
  canManage = false,
  canOpenItem = false,
  statusPending = false,
  restorePending = false,
  onBack,
  onEdit,
  onToggleStatus,
  onDelete,
  onRestore,
}: QcFormViewProps) {
  if (!form) {
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">Template Form QC tidak ditemukan</h1>
        <button type="button" className="text-sm underline underline-offset-4" onClick={onBack}>
          Kembali ke daftar
        </button>
      </PageContent>
    );
  }
  const deleted = form.deleted !== undefined;
  const inputCount = form.fields.filter((field) => field.type !== 'section').length;
  return (
    <ViewPage
      title={form.name}
      badge={deleted ? <DeletedBadge /> : <ActiveStatusBadge status={form.status} />}
      banner={
        form.deleted ? (
          <DeletedBanner
            info={form.deleted}
            canRestore={canManage}
            {...(onRestore ? { onRestore } : {})}
            restoring={restorePending}
          />
        ) : null
      }
      actionItems={
        deleted
          ? [
              {
                id: 'restore',
                action: 'restore',
                primary: true,
                busy: restorePending,
                hidden: !(canManage && onRestore),
                onSelect: () => onRestore?.(),
              },
            ]
          : [
              {
                id: 'edit',
                action: 'edit',
                label: 'Ubah',
                primary: true,
                hidden: !(canEdit && onEdit),
                onSelect: () => onEdit?.(),
              },
              {
                id: 'status',
                action: form.status === 'active' ? 'deactivate' : 'activate',
                primary: true,
                busy: statusPending,
                hidden: !(canEdit && onToggleStatus),
                onSelect: () => onToggleStatus?.(),
              },
              {
                id: 'delete',
                action: 'delete',
                hidden: !(canManage && form.status === 'inactive' && onDelete),
                onSelect: () => onDelete?.(),
              },
            ]
      }
      aside={
        <>
          <ViewMeta
            createdAt={form.createdAt}
            updatedBy={form.updatedBy}
            updatedAt={form.updatedAt}
          />
          <ActivityLog kind="qcForm" id={form.id} createdAt={form.createdAt} />
        </>
      }
    >
      <div className="space-y-6">
        <ViewSection title="Ringkasan">
          <DetailList
            items={[
              { label: 'Nama', value: form.name },
              {
                label: 'Deskripsi',
                value:
                  form.description.trim() === '' ? null : (
                    <span className="break-words whitespace-pre-wrap">{form.description}</span>
                  ),
              },
              { label: 'Versi', value: `v${form.version}` },
              { label: 'Jumlah isian', value: String(inputCount) },
              { label: 'Hasil pengisian', value: String(form.resultCount) },
            ]}
          />
        </ViewSection>
        <ViewSection title="Isian">
          <DataTable
            rows={form.fields}
            rowKey={(field) => field.key}
            columns={fieldColumns(indentedKeys(form.fields))}
            label="Isian form"
            fit="content"
            empty="Belum ada isian."
          />
        </ViewSection>
        <ViewSection title="Tipe terhubung">
          {form.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada Tipe yang memakai form ini.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {form.items.map((item) => (
                <li key={item.id}>
                  {canOpenItem ? (
                    <LinkCell to="/item/$itemId" params={{ itemId: item.id }}>
                      {item.label}
                    </LinkCell>
                  ) : (
                    item.label
                  )}
                </li>
              ))}
            </ul>
          )}
        </ViewSection>
      </div>
    </ViewPage>
  );
}
