// Demo build stand-in for '@/lib/supabase' (wired up by the vite alias in demo mode).
// Same exports as the real module, but backed by an in-browser Postgres.
import { PGlite } from '@electric-sql/pglite'
import { DemoDb, type QueryState, type Result } from './engine'
import { seedDemo, type DemoGameInfo, type DemoIdentity } from './seed'

const migrationFiles = import.meta.glob('/supabase/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const uuid = () => crypto.randomUUID()

export interface DemoState {
  ready: boolean
  error: string | null
  identities: DemoIdentity[]
  games: DemoGameInfo[]
  currentUserId: string | null
}

const state: DemoState = { ready: false, error: null, identities: [], games: [], currentUserId: null }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export const demo = {
  get state() {
    return state
  },
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  switchTo(userId: string | null) {
    state.currentUserId = userId
    emit()
  },
  async addPerson(name: string) {
    const db = await ready
    const id = uuid()
    await db.createUser(id, name)
    state.identities = [...state.identities, { userId: id, name, note: 'new' }]
    state.currentUserId = id
    emit()
    return id
  },
}

async function boot(): Promise<DemoDb> {
  try {
    // The page host only serves scripts, wasm and the like, so Postgres's file bundle comes base64'd in a script.
    const { default: b64 } = await import('virtual:pglite-fs-bundle')
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const pg = await PGlite.create({ fsBundle: new Blob([bytes]) })
    const migrations = Object.keys(migrationFiles).sort().map((k) => migrationFiles[k])
    const db = await DemoDb.setup(pg, migrations)
    const seeded = await seedDemo(db, uuid)
    state.identities = seeded.identities
    state.games = seeded.games
    state.currentUserId = seeded.identities[0].userId
    state.ready = true
    emit()
    return db
  } catch (e) {
    state.error = e instanceof Error ? e.message : String(e)
    emit()
    throw e
  }
}

const ready = boot()

// ---- realtime: every successful write pings every open channel ----
type Handler = () => void
const channels = new Set<DemoChannel>()
let pingTimer: ReturnType<typeof setTimeout> | null = null
function pingChannels() {
  if (pingTimer) return
  pingTimer = setTimeout(() => {
    pingTimer = null
    channels.forEach((c) => c.handlers.forEach((h) => h()))
  }, 30)
}

class DemoChannel {
  handlers: Handler[] = []
  name: string
  constructor(name: string) {
    this.name = name
  }
  on(_type: string, _filter: unknown, cb: Handler) {
    this.handlers.push(cb)
    return this
  }
  subscribe() {
    channels.add(this)
    return this
  }
}

// ---- query builder ----
class Query implements PromiseLike<Result<unknown>> {
  private q: QueryState
  constructor(table: string) {
    this.q = { table, columns: '*', filters: [], order: [], single: null }
  }
  select(columns = '*') {
    this.q.columns = columns
    return this
  }
  eq(col: string, value: unknown) {
    this.q.filters.push({ op: 'eq', col, value })
    return this
  }
  in(col: string, value: unknown[]) {
    this.q.filters.push({ op: 'in', col, value })
    return this
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.q.order.push({ col, asc: opts?.ascending ?? true })
    return this
  }
  maybeSingle() {
    this.q.single = 'maybe'
    return this
  }
  single() {
    this.q.single = 'one'
    return this
  }
  then<A = Result<unknown>, B = never>(
    ok?: ((v: Result<unknown>) => A | PromiseLike<A>) | null,
    fail?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return ready.then((db) => db.select(state.currentUserId, this.q)).then(ok, fail)
  }
}

const user = () => (state.currentUserId ? { id: state.currentUserId, is_anonymous: true } : null)

export const supabase = {
  from: (table: string) => new Query(table),
  async rpc(fn: string, args: Record<string, unknown> = {}) {
    const db = await ready
    const res = await db.rpc(state.currentUserId, fn, args)
    if (!res.error) pingChannels()
    return res
  },
  channel: (name: string) => new DemoChannel(name),
  async removeChannel(ch: DemoChannel) {
    channels.delete(ch)
    return 'ok'
  },
  auth: {
    async getSession() {
      await ready
      const u = user()
      return { data: { session: u ? { user: u, access_token: 'demo' } : null }, error: null }
    },
    async getUser() {
      await ready
      return { data: { user: user() }, error: null }
    },
    async signInAnonymously() {
      const n = state.identities.filter((i) => i.note === 'new').length + 1
      const id = await demo.addPerson(`Guest ${n}`)
      return { data: { user: { id }, session: {} }, error: null }
    },
    async signOut() {
      state.currentUserId = null
      emit()
      return { error: null }
    },
  },
}

export function resetAuthReady() {}

export async function ensureAnonymousAuth(): Promise<void> {
  await ready
  if (!state.currentUserId) await supabase.auth.signInAnonymously()
}

export async function getCurrentUserId(): Promise<string | null> {
  await ensureAnonymousAuth()
  return state.currentUserId
}
