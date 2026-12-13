import type { Db, DbStatement } from '@server/core/db';

/**
 * Penyela untuk tes balapan yang pasti urutannya: menjalankan penulis lain di tengah penulis yang diuji, tanpa menebak
 * waktu. Selalu panggil `restore`/`settled` di akhir tes.
 */

/** Menjalankan `action` tepat sebelum `batch()` berikutnya, yaitu sesudah pembacaan awal penulisnya. */
export function beforeNextBatch(db: Db, action: () => Promise<unknown>): () => void {
  const original = db.batch;
  const restore = () => {
    db.batch = original;
  };
  db.batch = (async (statements: DbStatement[]) => {
    restore();
    await action();
    return original(statements);
  }) as Db['batch'];
  return restore;
}

/**
 * Pada `transaction()` berikutnya: menjalankan `action` sebelum pernyataan pertama yang cocok `pattern`. `action` ditunggu
 * paling lama `waitMs`; bila ia tertahan kunci transaksi ini, transaksi diteruskan dan `action` selesai sesudah commit.
 * `settled()` mengembalikan hasil `action` (`null` bila tak pernah dijalankan).
 */
export function duringNextTransaction(
  db: Db,
  pattern: RegExp,
  action: () => Promise<unknown>,
  waitMs = 3000,
): { settled: () => Promise<PromiseSettledResult<unknown> | null> } {
  const original = db.transaction;
  let pending: Promise<PromiseSettledResult<unknown>> | null = null;
  const interrupt = async (sql: string) => {
    if (pending !== null || !pattern.test(sql)) return;
    pending = action().then(
      (value): PromiseSettledResult<unknown> => ({ status: 'fulfilled', value }),
      (reason): PromiseSettledResult<unknown> => ({ status: 'rejected', reason }),
    );
    await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, waitMs))]);
  };
  const wrap = (statement: DbStatement, sql: string): DbStatement => ({
    bind: (...values) => wrap(statement.bind(...values), sql),
    run: async () => {
      await interrupt(sql);
      return statement.run();
    },
    all: async <T>() => {
      await interrupt(sql);
      return statement.all<T>();
    },
    first: async <T>() => {
      await interrupt(sql);
      return statement.first<T>();
    },
  });
  db.transaction = (<T>(fn: Parameters<Db['transaction']>[0]) => {
    db.transaction = original;
    return original((tx) => fn({ prepare: (sql) => wrap(tx.prepare(sql), sql) })) as Promise<T>;
  }) as Db['transaction'];
  return {
    settled: async () => {
      db.transaction = original;
      return pending;
    },
  };
}
