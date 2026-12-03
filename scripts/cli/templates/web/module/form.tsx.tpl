import { useForm, useStore } from '@tanstack/react-form';
import { useEffect } from 'react';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FieldError } from '@/components/field-error';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  type {{pascal}}FormInput,
  type {{pascal}}FormOutput,
  {{camel}}FormSchema,
} from '../schemas';

export interface {{pascal}}FormProps {
  /** Id elemen `<form>`: tombol Simpan ada di luar form (bar `FormPage`) dan memakai `form={formId}`. */
  formId: string;
  defaultValues: {{pascal}}FormInput;
  submitError?: string | null;
  fieldErrors?: { name?: string };
  onSubmit: (values: {{pascal}}FormOutput) => Promise<unknown>;
  onBusyChange?: (busy: boolean) => void;
}

/**
 * Isi form {{label}}: field saja. Field yang merujuk record model lain wajib `LinkField`/`LinkMultiField`; pilihan dari
 * daftar tetap memakai `Select`/`MultiSelect` (jangan `<select>` bawaan), dan lampiran berkas lewat `FileDialog`.
 */
export function {{pascal}}Form({
  formId,
  defaultValues,
  submitError,
  fieldErrors,
  onSubmit,
  onBusyChange,
}: {{pascal}}FormProps) {
  const form = useForm({
    defaultValues,
    validators: { onSubmit: {{camel}}FormSchema },
    onSubmit: async ({ value }) => {
      await onSubmit({{camel}}FormSchema.parse(value));
    },
  });
  useUnsavedChanges(useStore(form.store, (state) => state.isDirty && !state.isSubmitSuccessful));
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  useEffect(() => onBusyChange?.(submitting), [submitting, onBusyChange]);

  return (
    <form
      id={formId}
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
            <Label htmlFor="{{kebab}}-name" required>
              Nama
            </Label>
            <Input
              id="{{kebab}}-name"
              aria-required="true"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            <FieldError errors={[...field.state.meta.errors, fieldErrors?.name]} />
          </div>
        )}
      </form.Field>
      {submitError ? (
        <p role="alert" className="text-sm text-destructive-text">
          {submitError}
        </p>
      ) : null}
      {/* Penerima Enter di kolom isian: tombol Simpan sebenarnya ada di bar `FormPage` (di luar form). */}
      <button type="submit" hidden tabIndex={-1} aria-hidden />
    </form>
  );
}
