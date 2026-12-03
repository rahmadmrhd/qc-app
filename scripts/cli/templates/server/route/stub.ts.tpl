// Rute `{{id}}` ({{verb}} {{path}}): kerangka dari `bun run qc make:route`. GANTI validator dan fungsi di bawah dengan
// isi yang sebenarnya; sampai itu dilakukan rute ini menjawab INTERNAL "belum diimplementasikan".
import type { ActorRef } from '@server/core/context';
import type { Env } from '@server/core/env';
import { appError } from '@server/core/errors';
@@id: import { readObject } from '@server/core/validate';
@@empty: import { readObject } from '@server/core/validate';
@@none: import { expectNull } from '@server/core/validate';
@@none: import type { {{resultType}} } from '{{typesModule}}';
@@id: import type { {{inputType}}, {{resultType}} } from '{{typesModule}}';
@@empty: import type { {{inputType}}, {{resultType}} } from '{{typesModule}}';

@@id: export function {{validatorName}}(raw: unknown): {{inputType}} {
@@id:   const reader = readObject(raw);
@@id:   const id = reader.str('id', { required: true, max: 100 });
@@id:   reader.done();
@@id:   return { id };
@@id: }
@@empty: export function {{validatorName}}(raw: unknown): {{inputType}} {
@@empty:   readObject(raw).done();
@@empty:   return {};
@@empty: }
@@none: export function {{validatorName}}(raw: unknown): null {
@@none:   return expectNull(raw);
@@none: }

@@id: export function {{functionName}}(
@@id:   _env: Env,
@@id:   _input: {{inputType}},
@@id:   _actor: ActorRef,
@@id: ): Promise<{{resultType}}> {
@@empty: export function {{functionName}}(
@@empty:   _env: Env,
@@empty:   _input: {{inputType}},
@@empty:   _actor: ActorRef,
@@empty: ): Promise<{{resultType}}> {
@@none: export function {{functionName}}(_env: Env, _actor: ActorRef): Promise<{{resultType}}> {
  throw appError('INTERNAL', '`{{id}}` belum diimplementasikan');
}
