import { appError } from '@server/core/errors';
import type { RouteTable } from '@server/core/router';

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

const notImplemented = (): never => {
  throw appError('NOT_FOUND', 'Rute Barang Masuk belum tersedia');
};

const pass = <T>(raw: unknown): T => raw as T;

/** Stub sementara untuk typecheck kontrak Task 2; diganti implementasi nyata di Task 5. */
export function arrivalRoutes(): Pick<RouteTable, ArrivalMethod> {
  return {
    'arrivals.list': {
      permission: { module: 'arrival', level: 'view' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.get': {
      permission: { module: 'arrival', level: 'view' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.rows': {
      permission: { module: 'arrival', level: 'view' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.checkSkus': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.mapSku': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.unmapSku': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.importStart': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.importRows': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.importFinish': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.update': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.remove': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
    'arrivals.restore': {
      permission: { module: 'arrival', level: 'edit' },
      validate: pass,
      handler: notImplemented,
    },
  };
}
