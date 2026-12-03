import type { RouteTable } from '@server/core/router';
import type { ApiId } from '@shared/contract';
import { get{{pascal}}Dto, list{{pluralPascal}}Dtos, save{{pascal}} } from './service';
@@glob: import { validateGet{{pascal}}, validateSave{{pascal}} } from './validate';
@@loc: import { validateGet{{pascal}}, validateList{{pluralPascal}}, validateSave{{pascal}} } from './validate';

/** Semua id kontrak grup `{{plural}}`: id baru di ApiContract tanpa handler di sini = galat tipe (dan sebaliknya). */
type {{pascal}}Method = Extract<ApiId, `{{plural}}.${string}`>;

/**
 * {{nounCap}} memakai izin modul `{{module}}`: list/get = {{read}}, save = {{write}}. Tabel bertipe `Pick<RouteTable, ...>` sehingga id
 * yang belum ada di `ApiContract` gagal typecheck. Daftarkan fungsi ini di `server/src/routes.ts` (`realRoutes()`).
 */
export function {{camel}}Routes(): Pick<RouteTable, {{pascal}}Method> {
  return {
    '{{plural}}.list': {
@@glob:       permission: { module: '{{module}}', level: '{{read}}' },
@@glob:       validate: () => null,
@@glob:       handler: (_input, ctx) => list{{pluralPascal}}Dtos(ctx.env),
@@loc:       permission: { module: '{{module}}', level: '{{read}}', scope: 'location' },
@@loc:       validate: validateList{{pluralPascal}},
@@loc:       handler: (_input, ctx) => list{{pluralPascal}}Dtos(ctx.env, ctx.locationIds),
    },
    '{{plural}}.get': {
@@glob:       permission: { module: '{{module}}', level: '{{read}}' },
@@loc:       permission: { module: '{{module}}', level: '{{read}}', scope: 'location' },
      validate: validateGet{{pascal}},
@@glob:       handler: (input, ctx) => get{{pascal}}Dto(ctx.env, input),
@@loc:       handler: (input, ctx) => get{{pascal}}Dto(ctx.env, input, ctx.locationIds),
    },
    '{{plural}}.save': {
@@glob:       permission: { module: '{{module}}', level: '{{write}}' },
@@loc:       permission: { module: '{{module}}', level: '{{write}}', scope: 'location' },
      validate: validateSave{{pascal}},
      handler: (input, ctx) => save{{pascal}}(ctx.env, input, ctx.user),
    },
  };
}
