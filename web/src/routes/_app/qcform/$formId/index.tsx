import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageContent } from '@/components/page/page-container';
import { useAfterDelete } from '@/components/page/use-after-delete';
import { ConfirmDeleteDialog } from '@/components/soft-delete/confirm-delete-dialog';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { itemLinkAccess } from '@/lib/link-access';
import { can, requirePermission } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { QcFormView } from '@/modules/qcform/components/qc-form-view';
import {
  qcFormQueryOptions,
  qcFormViewQueryOptions,
  useRemoveQcForm,
  useRestoreQcForm,
  useSetQcFormStatus,
} from '@/modules/qcform/queries';

export const Route = createFileRoute('/_app/qcform/$formId/')({
  staticData: {
    crumb: ({ params, queryClient }) => ({
      label:
        queryClient.getQueryData(qcFormQueryOptions(params.formId ?? '').queryKey)?.name ??
        'Detail',
    }),
  },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'qcform', 'view'),
  // Form yang tak ada/terhapus (bagi yang tak berhak) ditangani halaman sebagai "tidak ditemukan".
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(qcFormViewQueryOptions(params.formId))
      .catch(() => undefined),
  component: QcFormDetailRoute,
});

function isMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN');
}

function QcFormDetailRoute() {
  const { formId } = Route.useParams();
  const stack = useStackNavigation();
  const me = useMe();
  const query = useQuery(qcFormViewQueryOptions(formId));
  const form = query.data;
  const setStatus = useSetQcFormStatus();
  const remove = useRemoveQcForm();
  const restoreMutation = useRestoreQcForm();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canManage = can(me, 'qcform', 'manage');

  function restore() {
    restoreMutation
      .mutateAsync({ id: formId })
      .then(() => toast.success('Form QC dipulihkan'))
      .catch((error: unknown) => toast.error(describeError(error)));
  }
  const afterDelete = useAfterDelete({
    indexTo: '/qcform',
    canRestore: canManage,
    onRestore: restore,
  });

  if (query.isError && !isMissing(query.error)) throw query.error;
  if (query.isPending) {
    return (
      <PageContent>
        <p className="text-sm text-muted-foreground">Memuat…</p>
      </PageContent>
    );
  }

  return (
    <>
      <QcFormView
        form={form}
        canEdit={can(me, 'qcform', 'edit')}
        canManage={canManage}
        canOpenItem={itemLinkAccess(me).openItemHref !== undefined}
        statusPending={setStatus.isPending}
        restorePending={restoreMutation.isPending}
        onBack={() => stack.pop({ to: '/qcform' })}
        onEdit={() => stack.push({ to: '/qcform/$formId/edit', params: { formId } })}
        onToggleStatus={() =>
          setStatus.mutate(
            { id: formId, status: form?.status === 'active' ? 'inactive' : 'active' },
            { onError: (error) => toast.error(describeError(error)) },
          )
        }
        onDelete={() => setConfirmDelete(true)}
        onRestore={restore}
      />
      {form ? (
        <ConfirmDeleteDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          count={1}
          subject="Form QC"
          {...(form.items.length > 0
            ? { usage: `Dipakai ${form.items.length} Tipe; Tipe itu akan dilepas dari form ini` }
            : {})}
          onConfirm={() =>
            remove.mutate(
              { id: formId },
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
            )
          }
          busy={remove.isPending}
        />
      ) : null}
    </>
  );
}
