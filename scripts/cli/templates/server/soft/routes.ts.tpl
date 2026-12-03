import type { RouteTable } from '@server/core/router';
import type { ApiId } from '@shared/contract';
import { validateListWithStatus } from '@server/modules/access/validate';
import {
  get{{pascal}}Dto,
  list{{pluralPascal}}Dtos,
  remove{{pascal}},
  restore{{pascal}},
  save{{pascal}},
  set{{pascal}}Status,
  {{upper}}_MODULE,
} from './service';
import { validateGet{{pascal}}, validateSave{{pascal}}, validateSet{{pascal}}Status } from './validate';

/** Semua id kontrak grup `{{plural}}`: id baru di ApiContract tanpa handler di sini = galat tipe (dan sebaliknya). */
type {{pascal}}Method = Extract<ApiId, `{{plural}}.${string}`>;

/**
 * {{nounCap}}: list/get = {{read}}, save = {{write}}, status/hapus/pulihkan = {{manage}}. {{nounCap}} terhapus hanya terlihat bagi
 * `{{manage}}` (diperiksa di service). `validateListWithStatus` dipakai ulang dari modul access (bentuk `{ status? }`).
 * Rute batch (`setStatusBatch`, `removeBatch`, `restoreBatch`) sengaja tidak disertakan: tambahkan dari pola
 * `server/src/modules/customer/routes.ts` + `runRecordBatch` bila perlu. Daftarkan fungsi ini di
 * `server/src/routes.ts` (`realRoutes()`).
 */
export function {{camel}}Routes(): Pick<RouteTable, {{pascal}}Method> {
  return {
    '{{plural}}.list': {
      permission: { module: {{upper}}_MODULE, level: '{{read}}' },
      validate: validateListWithStatus,
      handler: (input, ctx) => list{{pluralPascal}}Dtos(ctx.env, input, ctx.user),
    },
    '{{plural}}.get': {
      permission: { module: {{upper}}_MODULE, level: '{{read}}' },
      validate: validateGet{{pascal}},
      handler: (input, ctx) => get{{pascal}}Dto(ctx.env, input, ctx.user),
    },
    '{{plural}}.save': {
      permission: { module: {{upper}}_MODULE, level: '{{write}}' },
      validate: validateSave{{pascal}},
      handler: (input, ctx) => save{{pascal}}(ctx.env, input, ctx.user),
    },
    '{{plural}}.setStatus': {
      permission: { module: {{upper}}_MODULE, level: '{{manage}}' },
      validate: validateSet{{pascal}}Status,
      handler: (input, ctx) => set{{pascal}}Status(ctx.env, input, ctx.user),
    },
    '{{plural}}.remove': {
      permission: { module: {{upper}}_MODULE, level: '{{manage}}' },
      validate: validateGet{{pascal}},
      handler: (input, ctx) => remove{{pascal}}(ctx.env, input, ctx.user),
    },
    '{{plural}}.restore': {
      permission: { module: {{upper}}_MODULE, level: '{{manage}}' },
      validate: validateGet{{pascal}},
      handler: (input, ctx) => restore{{pascal}}(ctx.env, input, ctx.user),
    },
  };
}
