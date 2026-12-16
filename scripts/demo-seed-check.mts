import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { DemoDb } from '../src/demo/engine'
import { seedDemo } from '../src/demo/seed'

const t0 = Date.now()
const pg = await PGlite.create()
const migs = fs.readdirSync('supabase/migrations').sort().map((f) => fs.readFileSync('supabase/migrations/' + f, 'utf8'))
const db = await DemoDb.setup(pg, migs)
console.log('migrated', Date.now() - t0)
const { identities, games } = await seedDemo(db, randomUUID)
console.log('seeded', Date.now() - t0, games)
const sam = identities[0].userId, priya = identities[1].userId
const g = games[0].id
const sel = (u: string, table: string, extra: object = {}) => db.select(u, { table, columns: '*', filters: [{ op: 'eq', col: 'game_id', value: g }], order: [], single: null, ...extra })
console.log('players as sam', ((await sel(sam, 'game_players')).data as any[]).map((p) => p.display_name + ':' + p.role))
console.log('boards visible to priya', ((await sel(priya, 'boards')).data as any[]).length)
console.log('boards visible to sam', ((await sel(sam, 'boards')).data as any[]).length)
console.log('reveal embed', JSON.stringify((await db.select(sam, { table: 'boards', columns: '*, owner:game_players!boards_owner_player_id_fkey(display_name), target:game_players!boards_target_player_id_fkey(display_name)', filters: [{ op: 'eq', col: 'game_id', value: g }], order: [], single: null })).data?.[0]).slice(0, 300))
console.log('feed', JSON.stringify((await db.rpc(priya, 'get_setup_feed', { p_game_id: games[1].id })).data).slice(0, 300))
console.log('progress', JSON.stringify((await db.rpc(sam, 'get_setup_progress', { p_game_id: games[1].id })).data))
console.log('game', JSON.stringify((await db.select(sam, { table: 'games', columns: '*', filters: [{ op: 'eq', col: 'id', value: g }], order: [], single: 'maybe' })).data))
console.log('bad rpc', (await db.rpc(priya, 'start_game', { p_game_id: g })).error)
console.log('scores', JSON.stringify((await sel(sam, 'score_events')).data))
console.log('similarity', (await db.pg.query('SELECT public.similarity($1, $2) s', ['Orders the weirdest drink', 'orders the weirdest drinks'])).rows)
const dup = await db.rpc(priya, 'submit_action', { p_game_id: games[1].id, p_target_player_id: (await db.pg.query<{id:string}>("SELECT id FROM public.game_players WHERE game_id=$1 AND display_name='Maya'", [games[1].id])).rows[0].id, p_text: 'Pays with exact change only!' })
console.log('duplicate rejected?', dup.error?.message)
