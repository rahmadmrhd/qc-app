import type { AccessRequestDto, UserDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable, type RowAction } from '@/components/data-table';
import { FormDialogShell } from '@/components/form-dialog-shell';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { useFrozen } from '@/hooks/use-frozen';
import { describeError } from '@/lib/api/describe-error';
import { formatStamp } from '@/lib/format-stamp';
import { pickFieldErrors } from '../lib/field-errors';
import { describeSaveError } from '../lib/stale';
import {
  accessRequestsQueryOptions,
  useApproveAccessRequest,
  useRejectAccessRequest,
} from '../queries';
import { toUserFormDefaults, type UserFormOutput } from '../schemas';
import { UserForm } from './user-form';
import type { UserFormReferenceProps } from './user-form-dialog';

const APPROVE_FORM_ID = 'access-request-form';
const ACCOUNT_LABELS = {
  inactive: 'Akun nonaktif',
  deleted: 'Akun terhapus',
  active: 'Akun aktif',
};

/** Isi awal form: akun yang sudah ada (diaktifkan kembali), atau hanya email. */
function defaultsOf(request: AccessRequestDto, user: UserDto | undefined, roleIds: string[]) {
  const base = toUserFormDefaults(user, roleIds);
  return { ...base, email: request.email, status: 'active' as const };
}

function ApproveBody({
  request: liveRequest,
  references,
  onClose,
  onBusyChange,
}: {
  request: AccessRequestDto;
  references: UserFormReferenceProps;
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  // Dibekukan selama dialog terbuka: isian dan versi akun yang dikirim selalu pasangan yang sama.
  const request = useFrozen(liveRequest);
  const approve = useApproveAccessRequest();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string }>({});

  async function handleSubmit(values: UserFormOutput) {
    setSubmitError(null);
    setFieldErrors({});
    try {
      await approve.mutateAsync({
        id: request.id,
        name: values.name,
        assignments: values.assignments,
        buAssignments: values.buAssignments,
        sharedAccount: values.sharedAccount,
        ...(request.user ? { expectedUpdatedAt: request.user.updatedAt } : {}),
      });
      toast.success('Permintaan disetujui');
      onClose();
    } catch (error) {
      const picked = pickFieldErrors(error, ['name'] as const);
      if (Object.keys(picked).length > 0) setFieldErrors(picked);
      else setSubmitError(describeSaveError(error));
    }
  }

  return (
    <UserForm
      {...references}
      formId={APPROVE_FORM_ID}
      // `edit` = email terkunci: email berasal dari permintaan.
      mode="edit"
      statusLockReason="Menyetujui permintaan selalu mengaktifkan akun."
      defaultValues={defaultsOf(
        request,
        request.user,
        references.roles.map((role) => role.id),
      )}
      submitError={submitError}
      fieldErrors={fieldErrors}
      onSubmit={handleSubmit}
      onBusyChange={onBusyChange}
    />
  );
}

/** Daftar permintaan akses yang menunggu di halaman Pengguna; tampil hanya bila ada isinya. */
export function AccessRequests({
  canManage,
  references,
}: {
  canManage: boolean;
  references: UserFormReferenceProps;
}) {
  const list = useQuery(accessRequestsQueryOptions());
  const reject = useRejectAccessRequest();
  const [approving, setApproving] = useState<AccessRequestDto | null>(null);
  const [rejecting, setRejecting] = useState<AccessRequestDto | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  const actions = (request: AccessRequestDto): RowAction[] => [
    {
      id: 'approve',
      action: 'activate',
      label: `Setujui ${request.email}`,
      shortLabel: 'Setujui',
      onSelect: () => setApproving(request),
    },
    {
      id: 'reject',
      action: 'delete',
      label: `Tolak ${request.email}`,
      shortLabel: 'Tolak',
      onSelect: () => setRejecting(request),
    },
  ];

  return (
    <>
      {rows.length > 0 ? (
        <section className="space-y-2" aria-labelledby="access-requests-heading">
          <h2 id="access-requests-heading" className="font-medium text-sm">
            Permintaan akses ({total})
          </h2>
          {total > rows.length ? (
            <p className="text-muted-foreground text-sm">
              Menampilkan {rows.length} terlama. Sisanya muncul setelah ini diproses.
            </p>
          ) : null}
          <DataTable
            rows={rows}
            rowKey={(request) => request.id}
            label="Permintaan akses"
            fit="content"
            selectLabel={(request) => request.email}
            actions={canManage ? actions : undefined}
            empty="Tidak ada permintaan."
            columns={[
              {
                id: 'email',
                header: 'Email',
                mobile: 'title',
                cell: (request) => request.email,
              },
              {
                id: 'status',
                header: 'Akun',
                cell: (request) =>
                  request.account === 'none' ? (
                    'Baru'
                  ) : (
                    <Badge variant="soft" color="warning">
                      {ACCOUNT_LABELS[request.account]}
                    </Badge>
                  ),
              },
              {
                id: 'createdAt',
                header: 'Diminta',
                cell: (request) => formatStamp(request.createdAt),
              },
            ]}
          />
        </section>
      ) : null}
      <FormDialogShell
        open={approving !== null}
        onOpenChange={(open) => (open ? undefined : setApproving(null))}
        formId={APPROVE_FORM_ID}
        title={`Setujui permintaan ${approving?.email ?? ''}`}
        submitLabel="Setujui"
        size="lg"
        submitting={busy}
        autoFocusField={false}
      >
        {approving ? (
          <ApproveBody
            key={approving.id}
            request={approving}
            references={references}
            onClose={() => setApproving(null)}
            onBusyChange={setBusy}
          />
        ) : null}
      </FormDialogShell>
      <AlertDialog
        open={rejecting !== null}
        onOpenChange={(open) => (open ? undefined : setRejecting(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tolak permintaan akses?</AlertDialogTitle>
            <AlertDialogDescription>
              {rejecting?.email} baru bisa meminta lagi setelah 24 jam.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!rejecting) return;
                reject.mutate(
                  { id: rejecting.id },
                  {
                    onSuccess: () => toast.success('Permintaan ditolak'),
                    onError: (error) => toast.error(describeError(error)),
                  },
                );
              }}
            >
              Tolak
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
