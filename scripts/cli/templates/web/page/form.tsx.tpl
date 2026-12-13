import { useForm, useStore } from '@tanstack/react-form';
import { createFileRoute } from '@tanstack/react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FieldError } from '@/components/field-error';
import { FormPage } from '@/components/page/form-page';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { requirePermission } from '@/modules/auth/permissions';

const FORM_ID = '{{module}}-{{page}}-form';

const formSchema = z.object({
  name: z.string().trim().min(1, 'Wajib diisi').max(100, 'Maksimal 100 karakter'),
});

// Form wajib punya `crumb` dan `pageWidth` (sempit = 'narrow'; lebar penuh = 'full'; bawaan = tanpa pageWidth).
// Tambahkan path rute ini ke himpunan yang sesuai di web/src/app/route-meta-coverage.test.ts bila belum.
export const Route = createFileRoute('/_app/{{module}}/{{page}}')({
  staticData: { crumb: '{{title}}', pageWidth: 'narrow' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, '{{permission}}', 'edit'),
  component: {{pascal}}Page,
});

function {{pascal}}Page() {
  // Navigasi rute form HANYA lewat `useStackNavigation` (aturan navigasi ponsel).
  const stack = useStackNavigation();
  const form = useForm({
    defaultValues: { name: '' },
    validators: { onSubmit: formSchema },
    onSubmit: async ({ value }) => {
      // Ganti dengan mutation dari queries.ts modul (`await mutateAsync(...)`) dan tangani galatnya.
      formSchema.parse(value);
      toast.success('Tersimpan');
      stack.pop({ to: '/{{module}}' });
    },
  });
  useUnsavedChanges(useStore(form.store, (state) => state.isDirty && !state.isSubmitSuccessful));
  const submitting = useStore(form.store, (state) => state.isSubmitting);

  return (
    <FormPage
      formId={FORM_ID}
      title="{{title}}"
      onCancel={() => stack.pop({ to: '/{{module}}' })}
      submitting={submitting}
    >
      <form
        id={FORM_ID}
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="name">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor="{{module}}-{{page}}-name" required>
                Nama
              </Label>
              <Input
                id="{{module}}-{{page}}-name"
                aria-required="true"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError errors={field.state.meta.errors} />
            </div>
          )}
        </form.Field>
        {/* Penerima Enter di kolom isian: tombol Simpan sebenarnya ada di bar `FormPage` (di luar form). */}
        <button type="submit" hidden tabIndex={-1} aria-hidden />
      </form>
    </FormPage>
  );
}
