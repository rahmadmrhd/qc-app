import type { RouteTable } from '@server/core/router';
import { importFinish, importRows, importStart } from './import';
import { mapSku, unmapSku } from './map';
import { checkArrivalSkus } from './resolve';
import {
  getArrival,
  listArrivalRows,
  listArrivals,
  removeArrival,
  restoreArrival,
  updateArrival,
} from './service';
import {
  validateCheckArrivalSkus,
  validateGetArrival,
  validateImportArrivalFinish,
  validateImportArrivalRows,
  validateImportArrivalStart,
  validateListArrivalRows,
  validateListArrivals,
  validateMapArrivalSku,
  validateRemoveArrival,
  validateRestoreArrival,
  validateUnmapArrivalSku,
  validateUpdateArrival,
} from './validate';

type ArrivalMethod =
  | 'arrivals.list'
  | 'arrivals.get'
  | 'arrivals.rows'
  | 'arrivals.checkSkus'
  | 'arrivals.mapSku'
  | 'arrivals.unmapSku'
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
    'arrivals.mapSku': {
      permission: EDIT,
      validate: validateMapArrivalSku,
      handler: (input, ctx) => mapSku(ctx.env, ctx.user, input),
    },
    'arrivals.unmapSku': {
      permission: EDIT,
      validate: validateUnmapArrivalSku,
      handler: async (input, ctx) => {
        await unmapSku(ctx.env, ctx.user, input);
        return { ok: true as const };
      },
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
