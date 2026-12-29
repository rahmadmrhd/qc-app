import type { RouteTable } from '@server/core/router';
import {
  getQcForm,
  listQcForms,
  listQcFormVersions,
  queryQcFormItemOptions,
  removeQcForm,
  restoreQcForm,
  saveQcForm,
  setQcFormStatus,
} from './service';
import {
  validateGetQcForm,
  validateListQcFormItemOptions,
  validateListQcForms,
  validateListQcFormVersions,
  validateSaveQcForm,
  validateSetQcFormStatus,
} from './validate';

type QcFormMethod =
  | 'qcForms.itemOptions'
  | 'qcForms.list'
  | 'qcForms.get'
  | 'qcForms.versions'
  | 'qcForms.save'
  | 'qcForms.setStatus'
  | 'qcForms.remove'
  | 'qcForms.restore';

/**
 * Form QC kustom: modul izin global `qcform`. Baca = view, simpan/status/pemilih Tipe = edit, hapus/pulihkan = manage.
 * Hak atas Tipe yang ditautkan (BU) diperiksa di layanan, bukan lewat izin modul.
 */
export function qcFormRoutes(): Pick<RouteTable, QcFormMethod> {
  return {
    'qcForms.itemOptions': {
      permission: { module: 'qcform', level: 'edit' },
      validate: validateListQcFormItemOptions,
      handler: (input, ctx) => queryQcFormItemOptions(ctx.env, ctx.user, input),
    },
    'qcForms.list': {
      permission: { module: 'qcform', level: 'view' },
      validate: validateListQcForms,
      handler: (input, ctx) => listQcForms(ctx.env, input, ctx.user),
    },
    'qcForms.get': {
      permission: { module: 'qcform', level: 'view' },
      validate: validateGetQcForm,
      handler: (input, ctx) => getQcForm(ctx.env, input, ctx.user),
    },
    'qcForms.versions': {
      permission: { module: 'qcform', level: 'view' },
      validate: validateListQcFormVersions,
      handler: (input, ctx) => listQcFormVersions(ctx.env, input, ctx.user),
    },
    'qcForms.save': {
      permission: { module: 'qcform', level: 'edit' },
      validate: validateSaveQcForm,
      handler: (input, ctx) => saveQcForm(ctx.env, input, ctx.user),
    },
    'qcForms.setStatus': {
      permission: { module: 'qcform', level: 'edit' },
      validate: validateSetQcFormStatus,
      handler: (input, ctx) => setQcFormStatus(ctx.env, input, ctx.user),
    },
    'qcForms.remove': {
      permission: { module: 'qcform', level: 'manage' },
      validate: validateGetQcForm,
      handler: (input, ctx) => removeQcForm(ctx.env, input, ctx.user),
    },
    'qcForms.restore': {
      permission: { module: 'qcform', level: 'manage' },
      validate: validateGetQcForm,
      handler: (input, ctx) => restoreQcForm(ctx.env, input, ctx.user),
    },
  };
}
