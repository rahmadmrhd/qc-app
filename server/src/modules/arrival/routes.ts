import type { RouteTable } from '@server/core/router';
import { checkArrivalSerials } from './check-serials';
import { importFinish, importRows, importStart } from './import';
import { listArrivalItemOptions, listArrivalTypeOptions } from './options';
import { checkArrivalSkus } from './resolve';
import {
  getArrival,
  listArrivalRows,
  listArrivalSerialGroups,
  listArrivalSerials,
  listArrivals,
  removeArrival,
  restoreArrival,
  updateArrival,
} from './service';
import {
  validateCheckArrivalSerials,
  validateCheckArrivalSkus,
  validateGetArrival,
  validateImportArrivalFinish,
  validateImportArrivalRows,
  validateImportArrivalStart,
  validateListArrivalItemOptions,
  validateListArrivalRows,
  validateListArrivalSerialGroups,
  validateListArrivalSerials,
  validateListArrivals,
  validateListArrivalTypeOptions,
  validateRemoveArrival,
  validateRestoreArrival,
  validateUpdateArrival,
} from './validate';

type ArrivalMethod =
  | 'arrivals.list'
  | 'arrivals.get'
  | 'arrivals.rows'
  | 'arrivals.checkSkus'
  | 'arrivals.checkSerials'
  | 'arrivals.serials'
  | 'arrivals.serialGroups'
  | 'arrivals.typeOptions'
  | 'arrivals.itemOptions'
  | 'arrivals.importStart'
  | 'arrivals.importRows'
  | 'arrivals.importFinish'
  | 'arrivals.update'
  | 'arrivals.remove'
  | 'arrivals.restore';

const VIEW = { module: 'arrival', level: 'view' } as const;
const EDIT = { module: 'arrival', level: 'edit' } as const;

/**
 * Barang Masuk (modul ber-BU `arrival`): izin rute memakai level global `arrival` (tertinggi dari penugasan BU);
 * pembatasan per BU dilakukan handler (di luar hak = `NOT_FOUND` seragam).
 */
export function arrivalRoutes(): Pick<RouteTable, ArrivalMethod> {
  return {
    'arrivals.list': {
      permission: VIEW,
      validate: validateListArrivals,
      handler: (input, ctx) => listArrivals(ctx.env, ctx.user, input),
    },
    'arrivals.get': {
      permission: VIEW,
      validate: validateGetArrival,
      handler: (input, ctx) => getArrival(ctx.env, ctx.user, input.id),
    },
    'arrivals.rows': {
      permission: VIEW,
      validate: validateListArrivalRows,
      handler: (input, ctx) => listArrivalRows(ctx.env, ctx.user, input.id, input),
    },
    'arrivals.checkSkus': {
      permission: EDIT,
      validate: validateCheckArrivalSkus,
      handler: (input, ctx) => checkArrivalSkus(ctx.env, ctx.user, input),
    },
    // Baca-saja untuk form Serial/Gudang: izin modul serial/serialwh (bukan arrival); handler membatasi pengungkapan.
    'arrivals.checkSerials': {
      permission: {
        anyOf: [
          { module: 'serial', level: 'edit' },
          { module: 'serialwh', level: 'edit' },
        ],
      },
      validate: validateCheckArrivalSerials,
      handler: (input, ctx) => checkArrivalSerials(ctx.env, ctx.user, input),
    },
    'arrivals.serials': {
      permission: VIEW,
      validate: validateListArrivalSerials,
      handler: (input, ctx) => listArrivalSerials(ctx.env, ctx.user, input),
    },
    'arrivals.serialGroups': {
      permission: VIEW,
      validate: validateListArrivalSerialGroups,
      handler: (input, ctx) => listArrivalSerialGroups(ctx.env, ctx.user, input),
    },
    'arrivals.typeOptions': {
      permission: VIEW,
      validate: validateListArrivalTypeOptions,
      handler: (input, ctx) => listArrivalTypeOptions(ctx.env, ctx.user, input),
    },
    'arrivals.itemOptions': {
      permission: EDIT,
      validate: validateListArrivalItemOptions,
      handler: (input, ctx) => listArrivalItemOptions(ctx.env, ctx.user, input),
    },
    'arrivals.importStart': {
      permission: EDIT,
      validate: validateImportArrivalStart,
      handler: (input, ctx) => importStart(ctx.env, ctx.user, input),
    },
    'arrivals.importRows': {
      permission: EDIT,
      validate: validateImportArrivalRows,
      handler: (input, ctx) => importRows(ctx.env, ctx.user, input.id, input),
    },
    'arrivals.importFinish': {
      permission: EDIT,
      validate: validateImportArrivalFinish,
      handler: (input, ctx) => importFinish(ctx.env, ctx.user, input.id, input),
    },
    'arrivals.update': {
      permission: EDIT,
      validate: validateUpdateArrival,
      handler: (input, ctx) =>
        updateArrival(ctx.env, ctx.user, input.id, input, input.expectedUpdatedAt),
    },
    'arrivals.remove': {
      permission: EDIT,
      validate: validateRemoveArrival,
      handler: (input, ctx) => removeArrival(ctx.env, ctx.user, input.id),
    },
    'arrivals.restore': {
      permission: EDIT,
      validate: validateRestoreArrival,
      handler: (input, ctx) => restoreArrival(ctx.env, ctx.user, input.id),
    },
  };
}
