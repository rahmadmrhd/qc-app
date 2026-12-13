import { z } from 'zod';

export const {{camel}}FormSchema = z.object({
  name: z.string().trim().min(1, 'Wajib diisi').max(100, 'Maksimal 100 karakter'),
});
export type {{pascal}}FormInput = z.input<typeof {{camel}}FormSchema>;
export type {{pascal}}FormOutput = z.output<typeof {{camel}}FormSchema>;

export function to{{pascal}}FormDefaults(
  {{camel}}: { name: string } | undefined,
): {{pascal}}FormInput {
  return { name: {{camel}}?.name ?? '' };
}
