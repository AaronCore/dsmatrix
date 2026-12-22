/**
 * Storage behind one small interface, with two engines: PostgreSQL for
 * deployments and SQLite (Node's built-in `node:sqlite`) for evaluation and
 * tests.
 *
 * Queries are written once, in the subset both engines share: `$1` style
 * parameters, TEXT / BIGINT / INTEGER columns, no engine-specific functions,
 * no RETURNING, no JSON operators. Timestamps are epoch milliseconds,
 * booleans are 0/1 integers, structured values are JSON text. Keeping to that
 * subset is what lets other relational databases be added later.
 * @module @dsmatrix/server/db
 */

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export type Row = Record<string, unknown>
export type Param = string | number | null

export interface TransactionOptions {
  isolation?: 'serializable' | 'read_committed'
}

export interface Db {
  readonly engine: 'sqlite' | 'postgres'
  all<T extends object = Row>(sql: string, params?: Param[]): Promise<T[]>
  get<T extends object = Row>(sql: string, params?: Param[]): Promise<T | undefined>
  run(sql: string, params?: Param[]): Promise<number>
  /** SQLite serializes transactions. PostgreSQL defaults to serializable isolation. */
  transaction<T>(work: (db: Db) => Promise<T>, options?: TransactionOptions): Promise<T>
  close(): Promise<void>
}

function postgresErrorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined
}

export function isSerializationFailure(error: unknown): boolean {
  return postgresErrorCode(error) === '40001'
}

/**
 * PostgreSQL SERIALIZABLE often surfaces unique_violation (23505) when two
 * sessions insert the same primary key after reading one snapshot — the audit
 * chain tip is the usual case. Retry once; a genuine duplicate still fails the
 * second attempt. This is not a blanket swallow of unique constraints.
 */
export function isRetryable(error: unknown): boolean {
  const code = postgresErrorCode(error)
  return code === '40001' || code === '23505'
}

/** Retry a database-only transaction on PostgreSQL SSI / unique conflicts. */
export async function retryTransaction<T>(db: Db, work: (tx: Db) => Promise<T>, options?: TransactionOptions): Promise<T> {
  const MAX_RETRIES = 4
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await db.transaction(work, options)
    } catch (error) {
      if (!isRetryable(error) || attempt >= MAX_RETRIES) throw error
    }
  }
}

/** PostgreSQL returns BIGINT as a string; every number here fits a double. */
function normalise<T extends object>(row: Row): T {
  const out: Row = {}
  for (const [key, value] of Object.entries(row)) out[key] = typeof value === 'bigint' ? Number(value) : value
  return out as T
}

async function openSqlite(file: string): Promise<Db> {
  const { DatabaseSync } = await import('node:sqlite')
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const database = new DatabaseSync(file)
  database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  const sqliteSql = (sql: string): string => sql.replace(/\$(\d+)/g, '?$1')
  const MAX_STMT_CACHE = 512
  const MAX_CACHED_SQL_LEN = 4096
  type StatementLike = ReturnType<typeof database.prepare>
  const stmtCache = new Map<string, StatementLike>()
  const prepare = (sql: string): StatementLike => {
    if (sql.length > MAX_CACHED_SQL_LEN) return database.prepare(sqliteSql(sql))
    const cached = stmtCache.get(sql)
    if (cached !== undefined) {
      stmtCache.delete(sql)
      stmtCache.set(sql, cached)
      return cached
    }
    const stmt = database.prepare(sqliteSql(sql))
    if (stmtCache.size >= MAX_STMT_CACHE) {
      const oldest = stmtCache.keys().next().value
      if (oldest !== undefined) stmtCache.delete(oldest)
    }
    stmtCache.set(sql, stmt)
    return stmt
  }
  // Keep outside statements out of a transaction even when its callback yields.
  let chain: Promise<unknown> = Promise.resolve()
  const inner: Db = {
    engine: 'sqlite',
    all: <T extends object>(sql: string, params: Param[] = []) => Promise.resolve(prepare(sql).all(...params).map(row => normalise<T>(row as Row))),
    get: <T extends object>(sql: string, params: Param[] = []) => {
      const row = prepare(sql).get(...params) as Row | undefined
      return Promise.resolve(row === undefined ? undefined : normalise<T>(row))
    },
    run: (sql, params = []) => Promise.resolve(Number(prepare(sql).run(...params).changes)),
    transaction: () => Promise.reject(new Error('nested transactions are not supported')),
    close: () => { stmtCache.clear(); database.close(); return Promise.resolve() },
  }
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = chain.then(work)
    chain = next.catch(() => undefined)
    return next
  }
  return {
    engine: 'sqlite',
    all: <T extends object>(sql: string, params: Param[] = []) => enqueue(() => inner.all<T>(sql, params)),
    get: <T extends object>(sql: string, params: Param[] = []) => enqueue(() => inner.get<T>(sql, params)),
    run: (sql, params) => enqueue(() => inner.run(sql, params)),
    transaction: work => enqueue(async () => {
      database.exec('BEGIN IMMEDIATE')
      try {
        const result = await work(inner)
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    }),
    close: () => enqueue(() => inner.close()),
  }
}

/** Describe the PostgreSQL host/port/database for startup logs without exposing credentials. */
export function describePostgresTarget(url: string): string {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname || 'localhost'
    const port = parsed.port || '5432'
    const dbName = parsed.pathname.replace(/^\//, '')
    return host + ':' + port + (dbName ? '/' + dbName : '')
  } catch {
    return 'postgres'
  }
}

async function openPostgres(url: string, options?: { poolMax?: number }): Promise<Db> {
  console.log('[db] connecting to database at ' + describePostgresTarget(url))
  const pg = await import('pg')
  const rawStatementTimeout = process.env['DSMATRIX_DB_STATEMENT_TIMEOUT_MS']
  const parsedStatementTimeout = rawStatementTimeout === undefined || rawStatementTimeout.trim() === ''
    ? 60_000
    : Number.parseInt(rawStatementTimeout, 10)
  const statementTimeout = Number.isSafeInteger(parsedStatementTimeout) && parsedStatementTimeout > 0
    ? parsedStatementTimeout
    : undefined
  const pool = new pg.default.Pool({
    connectionString: url,
    max: options?.poolMax ?? 25,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
    ...(statementTimeout !== undefined ? { statement_timeout: statementTimeout } : {}),
  })
  pool.on('error', (error: unknown) => {
    console.error('[db] idle pool client error', error)
  })
  const wrap = (query: (sql: string, params: Param[]) => Promise<{ rows: Row[]; rowCount: number | null }>): Omit<Db, 'transaction' | 'close' | 'engine'> => ({
    all: async <T extends object>(sql: string, params: Param[] = []) => (await query(sql, params)).rows.map(row => normalise<T>(row)),
    get: async <T extends object>(sql: string, params: Param[] = []) => {
      const row = (await query(sql, params)).rows[0]
      return row === undefined ? undefined : normalise<T>(row)
    },
    run: async (sql: string, params: Param[] = []) => (await query(sql, params)).rowCount ?? 0,
  })
  // Numeric columns arrive as numbers: BIGINT (20) and NUMERIC (1700).
  pg.default.types.setTypeParser(20, value => Number(value))
  return {
    engine: 'postgres',
    ...wrap((sql, params) => pool.query(sql, params)),
    async transaction<T>(work: (inner: Db) => Promise<T>, txOptions?: TransactionOptions): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query(txOptions?.isolation === 'read_committed' ? 'BEGIN' : 'BEGIN ISOLATION LEVEL SERIALIZABLE')
        const inner: Db = {
          engine: 'postgres',
          ...wrap((sql, params) => client.query(sql, params)),
          transaction: () => Promise.reject(new Error('nested transactions are not supported')),
          close: () => Promise.resolve(),
        }
        const result = await work(inner)
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}

/** `sqlite:<path>` (or `sqlite::memory:`) or a `postgres://` URL. */
export function openDb(url: string, options?: { poolMax?: number }): Promise<Db> {
  if (url.startsWith('sqlite:')) return openSqlite(url.slice('sqlite:'.length) || ':memory:')
  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) return openPostgres(url, options)
  throw new Error('DATABASE_URL must start with sqlite: or postgres://')
}
