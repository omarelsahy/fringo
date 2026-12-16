// Demo-only in-browser backend: real Fringo migrations running in PGlite (Postgres in WASM),
// behind a tiny stand-in for the parts of supabase-js the app uses.
import type { PGlite, Transaction } from '@electric-sql/pglite'

export const PRELUDE = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE auth.users (id uuid PRIMARY KEY, raw_user_meta_data jsonb DEFAULT '{}'::jsonb, created_at timestamptz DEFAULT now());
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
CREATE PUBLICATION supabase_realtime;

-- Stand-in for pg_trgm's similarity(): same trigram rules, plain SQL.
CREATE FUNCTION public.demo_trigrams(p text) RETURNS SETOF text LANGUAGE sql IMMUTABLE AS $$
  SELECT DISTINCT substr(w, i, 3)
  FROM (SELECT '  ' || x || ' ' AS w FROM regexp_split_to_table(lower(coalesce(p, '')), '[^[:alnum:]]+') x WHERE x <> '') words,
       generate_series(1, length(w) - 2) i
$$;
CREATE FUNCTION public.similarity(a text, b text) RETURNS real LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN u = 0 THEN 0 ELSE i::real / u END
  FROM (
    SELECT (SELECT count(*) FROM (SELECT public.demo_trigrams(a) INTERSECT SELECT public.demo_trigrams(b)) x) AS i,
           (SELECT count(*) FROM (SELECT public.demo_trigrams(a) UNION SELECT public.demo_trigrams(b)) y) AS u
  ) c
$$;
`

// The browser build ships no Postgres extensions: pgcrypto is unused (gen_random_uuid is built in)
// and pg_trgm's similarity() is replaced above, so drop the extension and its index.
export function adaptMigration(sql: string): string {
  return sql
    .replace(/CREATE EXTENSION[^;]*;/gi, '')
    .replace(/CREATE INDEX[^;]*gin_trgm_ops[^;]*;/gi, '')
}

type Row = Record<string, unknown>
export type PgError = { message: string; code?: string; details?: string; hint?: string }
export type Result<T> = { data: T | null; error: PgError | null }

function normalize(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString()
  if (typeof v === 'bigint') return Number(v)
  if (Array.isArray(v)) return v.map(normalize)
  if (v && typeof v === 'object') {
    const out: Row = {}
    for (const [k, x] of Object.entries(v)) out[k] = normalize(x)
    return out
  }
  return v
}

function toError(e: unknown): PgError {
  const err = e as { message?: string; code?: string; detail?: string; hint?: string }
  return { message: err?.message ?? String(e), code: err?.code, details: err?.detail, hint: err?.hint }
}

const ident = (s: string) => '"' + s.replace(/"/g, '""') + '"'

export class DemoDb {
  private fnMeta = new Map<string, { set: boolean; composite: boolean; void: boolean }>()
  pg: PGlite
  constructor(pg: PGlite) {
    this.pg = pg
  }

  static async setup(pg: PGlite, migrations: string[]) {
    await pg.exec(PRELUDE)
    for (const sql of migrations) await pg.exec(adaptMigration(sql))
    return new DemoDb(pg)
  }

  async asUser<T>(userId: string | null, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.pg.transaction(async (tx) => {
      await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId ?? ''])
      await tx.exec(`SET LOCAL ROLE ${userId ? 'authenticated' : 'anon'}`)
      return fn(tx)
    })
  }

  async createUser(id: string, displayName: string) {
    await this.pg.query(`INSERT INTO auth.users (id, raw_user_meta_data) VALUES ($1, $2)`, [
      id,
      JSON.stringify({ display_name: displayName }),
    ])
  }

  private async meta(fn: string) {
    let m = this.fnMeta.get(fn)
    if (!m) {
      const r = await this.pg.query<{ proretset: boolean; typtype: string; typname: string }>(
        `SELECT p.proretset, t.typtype, t.typname FROM pg_proc p JOIN pg_type t ON t.oid = p.prorettype
         WHERE p.proname = $1 AND p.pronamespace = 'public'::regnamespace LIMIT 1`,
        [fn],
      )
      if (!r.rows[0]) throw new Error(`Could not find the function public.${fn}`)
      const x = r.rows[0]
      m = { set: x.proretset, composite: x.typtype === 'c' || x.typname === 'record', void: x.typname === 'void' }
      this.fnMeta.set(fn, m)
    }
    return m
  }

  async rpc(userId: string | null, fn: string, args: Record<string, unknown>): Promise<Result<unknown>> {
    try {
      const m = await this.meta(fn)
      const keys = Object.keys(args)
      const params = keys.map((k) => args[k])
      const argSql = keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')
      const rows = await this.asUser(userId, async (tx) =>
        (await tx.query<Row>(`SELECT * FROM public.${ident(fn)}(${argSql})`, params)).rows,
      )
      let data: unknown
      if (m.void) data = null
      else if (m.set) data = m.composite ? rows : rows.map((r) => Object.values(r)[0])
      else data = m.composite ? rows[0] ?? null : rows[0] ? Object.values(rows[0])[0] : null
      return { data: normalize(data), error: null }
    } catch (e) {
      return { data: null, error: toError(e) }
    }
  }

  async select(userId: string | null, q: QueryState): Promise<Result<unknown>> {
    try {
      const params: unknown[] = []
      const p = (v: unknown) => {
        params.push(v)
        return `$${params.length}`
      }
      const cols = selectList(q.table, q.columns)
      const where = q.filters.map((f) => {
        if (f.op === 'eq') return `t.${ident(f.col)} = ${p(f.value)}`
        const list = f.value as unknown[]
        if (!list.length) return 'false'
        return `t.${ident(f.col)}::text IN (${list.map((v) => p(String(v))).join(', ')})`
      })
      let sql = `SELECT ${cols} FROM public.${ident(q.table)} t`
      if (where.length) sql += ` WHERE ${where.join(' AND ')}`
      if (q.order.length) sql += ` ORDER BY ${q.order.map((o) => `t.${ident(o.col)} ${o.asc ? 'ASC' : 'DESC'}`).join(', ')}`
      const rows = await this.asUser(userId, async (tx) => (await tx.query<Row>(sql, params)).rows)
      const data = normalize(rows) as Row[]
      if (q.single === 'maybe') {
        if (data.length > 1) return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } }
        return { data: data[0] ?? null, error: null }
      }
      if (q.single === 'one') {
        if (data.length !== 1) return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } }
        return { data: data[0], error: null }
      }
      return { data, error: null }
    } catch (e) {
      return { data: null, error: toError(e) }
    }
  }
}

// Supports "*", "a, b" and embeds like "alias:table!table_col_fkey(col, col)".
function selectList(table: string, columns: string): string {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of columns) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
    .map((part) => {
      if (part === '*') return 't.*'
      const embed = part.match(/^(\w+):(\w+)!(\w+)\(([^)]*)\)$/)
      if (embed) {
        const [, alias, other, fk, inner] = embed
        const fkCol = fk.replace(new RegExp(`^${table}_`), '').replace(/_fkey$/, '')
        const innerCols = inner.split(',').map((c) => `o.${ident(c.trim())}`).join(', ')
        return `(SELECT row_to_json(x) FROM (SELECT ${innerCols} FROM public.${ident(other)} o WHERE o.id = t.${ident(fkCol)}) x) AS ${ident(alias)}`
      }
      return `t.${ident(part)}`
    })
    .join(', ')
}

export interface QueryState {
  table: string
  columns: string
  filters: { op: 'eq' | 'in'; col: string; value: unknown }[]
  order: { col: string; asc: boolean }[]
  single: 'maybe' | 'one' | null
}
