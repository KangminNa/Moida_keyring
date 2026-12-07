import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

/** 연결은 첫 쿼리 때 맺는다. */
export function createDb(url: string) {
  const client = postgres(url, { max: 10 });
  return drizzle(client, { schema });
}

export type DB = ReturnType<typeof createDb>;
/** db.transaction(async (tx) => …)의 tx */
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
/** 트랜잭션 안팎 어디서나 부를 수 있는 함수의 db 인자 */
export type DbOrTx = DB | Tx;
