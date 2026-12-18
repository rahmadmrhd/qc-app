import { formatBuLabel } from '@shared/business-units';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageContent } from '@/components/page/page-container';
import { useAfterDelete } from '@/components/page/use-after-delete';
import {
  DetailList,
  type ViewAction,
  ViewMeta,
  ViewPage,
  ViewSection,
} from '@/components/page/view-page';
import { ConfirmDeleteDialog } from '@/components/soft-delete/confirm-delete-dialog';
import { DeletedBadge } from '@/components/soft-delete/deleted-badge';
import { DeletedBanner } from '@/components/soft-delete/deleted-banner';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { ActivityLog } from '@/modules/activity/components/activity-log';
import { can } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { formatDay } from '@/modules/serial/lib/labels';
import { arrivalQueryOptions, useRemoveArrival, useRestoreArrival } from '../queries';
import { ArrivalFormDialog } from './arrival-form-dialog';
import { ArrivalGroups } from './arrival-groups';

export interface ArrivalDetailViewProps {
  entryId: string;
}

function isMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN');
}

/**
 * Halaman detail satu entry Barang Masuk (kit `ViewPage`): ringkasan kepala entry, catatan terender Markdown,
 * daftar serial dikelompokkan per tipe, aksi Ubah/Hapus/Pulihkan bagi pemegang `arrival: edit`, dan panel samping
 * `ViewMeta` + `ActivityLog kind="arrival"`.
 */
export function ArrivalDetailView({ entryId }: ArrivalDetailViewProps) {
  const me = useMe();
  const query = useQuery(arrivalQueryOptions(entryId));
  const removeArrival = useRemoveArrival();
  const restoreArrival = useRestoreArrival();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const entry = query.data;
  const canEdit = entry?.canEdit ?? false;

  function restore() {
    restoreArrival
      .mutateAsync({ id: entryId })
      .then(() => {
        toast.success('Entry Barang Masuk dipulihkan');
        void query.refetch();
      })
      .catch((error: unknown) => toast.error(describeError(error)));
  }

  const afterDelete = useAfterDelete({
    indexTo: '/serial/barang-masuk',
    canRestore: canEdit,
    onRestore: restore,
  });

  function remove() {
    removeArrival.mutate(
      { id: entryId },
      {
        onSuccess: () => {
          setConfirmDelete(false);
          afterDelete();
        },
        onError: (error) => {
          setConfirmDelete(false);
          toast.error(describeError(error));
        },
      },
    );
  }

  if (query.isPending) {
    return (
      <PageContent>
        <p className="text-sm text-muted-foreground">Memuat…</p>
      </PageContent>
    );
  }

  if (query.isError || !entry) {
    const missing = isMissing(query.error);
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">
          {missing ? 'Entry Barang Masuk tidak ditemukan' : 'Entry Barang Masuk tidak dapat dimuat'}
        </h1>
        {missing ? null : (
          <p role="alert" className="text-sm text-destructive-text">
            {describeError(query.error)}
          </p>
        )}
        <Button asChild variant="outline" color="primary">
          <Link to="/serial/barang-masuk">Kembali ke daftar Barang Masuk</Link>
        </Button>
      </PageContent>
    );
  }

  const deleted = entry.deleted !== undefined;
  const buLabel = formatBuLabel({ code: entry.buCode, name: entry.buName });
  const canOpenBrand = can(me, 'item', 'view');
  const canOpenBu = can(me, 'access', 'view');

  const actionItems: ViewAction[] = deleted
    ? [
        {
          id: 'restore',
          action: 'restore',
          primary: true,
          busy: restoreArrival.isPending,
          hidden: !canEdit,
          onSelect: restore,
        },
      ]
    : [
        {
          id: 'edit',
          action: 'edit',
          label: 'Ubah',
          primary: true,
          hidden: !canEdit,
          onSelect: () => setEditOpen(true),
        },
        {
          id: 'delete',
          action: 'delete',
          hidden: !canEdit,
          onSelect: () => setConfirmDelete(true),
        },
      ];

  return (
    <>
      <ViewPage
        title={entry.number}
        badge={deleted ? <DeletedBadge /> : undefined}
        actionItems={actionItems}
        banner={
          entry.deleted ? (
            <DeletedBanner
              info={entry.deleted}
              canRestore={canEdit}
              onRestore={restore}
              restoring={restoreArrival.isPending}
            />
          ) : null
        }
        aside={
          <>
            <ViewMeta
              createdBy={entry.createdBy}
              createdAt={entry.createdAt}
              updatedBy={entry.updatedBy}
              updatedAt={entry.updatedAt}
            />
            <ActivityLog kind="arrival" id={entry.id} createdAt={entry.createdAt} />
          </>
        }
      >
        <ViewSection title="Ringkasan">
          <DetailList
            items={[
              { label: 'Tanggal kedatangan', value: formatDay(entry.arrivedOn) },
              { label: 'No PO', value: entry.poNumber || '—' },
              {
                label: 'Brand',
                value: canOpenBrand ? (
                  <Link
                    to="/item/brands/$brandId"
                    params={{ brandId: entry.brandId }}
                    className="font-medium text-info-text underline-offset-4 hover:underline"
                  >
                    {entry.brandName}
                  </Link>
                ) : (
                  entry.brandName
                ),
              },
              {
                label: 'BU',
                value: canOpenBu ? (
                  <Link
                    to="/access/business-units/$businessUnitId"
                    params={{ businessUnitId: entry.buId }}
                    className="font-medium text-info-text underline-offset-4 hover:underline"
                  >
                    {buLabel}
                  </Link>
                ) : (
                  buLabel
                ),
              },
              {
                label: 'Isi',
                value: `${entry.rowCount} serial · ${entry.itemCount} tipe · ${entry.cartonCount} karton`,
              },
              { label: 'File asal', value: entry.fileName || '—' },
            ]}
          />
        </ViewSection>

        {entry.note.trim() !== '' ? (
          <ViewSection title="Catatan">
            <MarkdownView source={entry.note} className="[&_p]:whitespace-pre-line" />
          </ViewSection>
        ) : null}

        <ViewSection title="Daftar serial">
          <ArrivalGroups entryId={entry.id} groups={entry.groups} />
        </ViewSection>
      </ViewPage>

      <ArrivalFormDialog open={editOpen} onOpenChange={setEditOpen} entry={entry} />

      <ConfirmDeleteDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        count={1}
        subject="entry Barang Masuk"
        usage={`${entry.number} memuat ${entry.rowCount} serial. Rujukan serial akan kembali ke entry sebelumnya bila ada.`}
        onConfirm={remove}
        busy={removeArrival.isPending}
      />
    </>
  );
}
