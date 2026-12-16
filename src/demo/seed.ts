import type { DemoDb } from './engine'

export interface DemoIdentity {
  userId: string
  name: string
  note?: string
}

export interface DemoGameInfo {
  id: string
  name: string
  status: string
  inviteCode: string
}

const ACTIONS = [
  'Orders the weirdest drink on the menu',
  'Starts an impromptu group singalong',
  'Challenges someone to arm wrestling',
  'Takes a selfie with a stranger',
  'Invents a new cocktail name out loud',
  'Gives a dramatic toast to nobody in particular',
  'Vanishes for ten minutes without explanation',
  'Brings up an embarrassing high school story',
  'Tries to start a conga line',
  'Splits the bill in the most complicated way possible',
  'Gets overly competitive at a bar game',
  'Becomes best friends with the bartender',
  'Acts as the self-appointed tour guide',
  'Orders food for the whole table without asking',
  'Quotes a movie loudly and badly',
  'Loses their phone and does not care',
  'Convinces someone to do karaoke',
  'Tells a story that goes on way too long',
  'Hijacks the playlist',
  'Gets a name wrong with total confidence',
  'Proposes an absurd group challenge',
  'Gets philosophical after one drink',
  'Pays with exact change only',
  'Dances like nobody is watching',
  'Mentions their ex within the first hour',
  'Asks the waiter for a personal recommendation then ignores it',
  'Checks the sports score every five minutes',
  'Falls asleep somewhere unexpected',
  'Starts a debate about pineapple on pizza',
  'Says "one more round" at least twice',
  'Shows everyone photos of their pet',
  'Narrates what everyone is doing like a nature documentary',
  'Pretends to know a song they clearly do not know',
  'Spills a drink and blames the table',
  'Insists on taking a group photo',
  'Speaks in a fake accent for a whole conversation',
  'Rates every dish out of ten',
  'Brings up a conspiracy theory',
  'Calls someone "my guy" unironically',
  'Tries to haggle somewhere you cannot haggle',
  'Leaves a voice note instead of texting',
  'Hums the same song all night',
  'Wears sunglasses indoors',
  'Asks "wait what are we talking about"',
  'Makes up a fake fun fact and commits to it',
  'Compliments a stranger on their shoes',
  'Volunteers someone else for something',
  'Orders dessert first',
  'Explains the rules of a sport nobody asked about',
  'Starts planning the next trip mid-conversation',
  'Calls their mum during the night',
  'Says "I am never drinking again"',
  'Does an impression of someone at the table',
  'Turns any topic into a story about themselves',
  'Asks the DJ for a song request',
  'Laughs at their own joke before the punchline',
  'Steals a fry off someone else\'s plate',
  'Brings snacks from home',
  'Writes something on a napkin and keeps it',
  'Forgets why they walked into a room',
]

const PEOPLE = ['Sam', 'Priya', 'Jordan', 'Lee', 'Maya']

export async function seedDemo(db: DemoDb, uuid: () => string) {
  const identities: DemoIdentity[] = PEOPLE.map((name, i) => ({
    userId: uuid(),
    name,
    note: i === 0 ? 'host' : undefined,
  }))
  for (const p of identities) await db.createUser(p.userId, p.name)
  const [host, ...guests] = identities

  const must = async <T>(userId: string, fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(userId, fn, args)
    if (error) throw new Error(`${fn}: ${error.message}`)
    return data as T
  }

  const settings = {
    p_category: null,
    p_board_rows: 3,
    p_board_cols: 3,
    p_has_free_space: true,
    p_actions_per_target: 8,
    p_guesses_per_target: 2,
    p_allow_diagonals: true,
  }

  const inviteCode = async (gameId: string) =>
    (await db.pg.query<{ invite_code: string }>('SELECT invite_code FROM public.games WHERE id = $1', [gameId])).rows[0].invite_code

  const makeGame = async (name: string, people: DemoIdentity[]) => {
    const gameId = await must<string>(host.userId, 'create_game', { p_name: name, p_display_name: host.name, ...settings })
    const code = await inviteCode(gameId)
    for (const g of people) await must(g.userId, 'join_game', { p_invite_code: code, p_display_name: g.name })
    return { gameId, code }
  }

  const playerIds = async (gameId: string) => {
    const r = await db.pg.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM public.game_players WHERE game_id = $1 AND status = 'active' ORDER BY joined_at`,
      [gameId],
    )
    return r.rows
  }

  let actionIdx = 0
  const nextAction = () => ACTIONS[actionIdx++ % ACTIONS.length]

  // Each submitter writes `perSubmitter` actions about every other player, then a few upvotes.
  const seedSubmissions = async (gameId: string, perSubmitter: (targetIdx: number) => number) => {
    const players = await playerIds(gameId)
    const subs: { id: string; by: string; target: string }[] = []
    for (const [ti, target] of players.entries()) {
      const n = perSubmitter(ti)
      for (const sub of players) {
        if (sub.id === target.id) continue
        for (let k = 0; k < n; k++) {
          const id = await must<string>(sub.user_id, 'submit_action', {
            p_game_id: gameId,
            p_target_player_id: target.id,
            p_text: nextAction(),
          })
          subs.push({ id, by: sub.id, target: target.id })
        }
      }
    }
    for (const [i, s] of subs.entries()) {
      for (const voter of players) {
        if (voter.id === s.by || voter.id === s.target) continue
        if ((i + voter.id.charCodeAt(0)) % 3 === 0) continue
        await must(voter.user_id, 'upvote_submission', { p_submission_id: s.id })
      }
    }
  }

  // 1. Active game with boards and a few marks.
  const active = await makeGame('Friday night out', guests)
  await must(host.userId, 'start_setup', { p_game_id: active.gameId })
  actionIdx = 0
  await seedSubmissions(active.gameId, () => 3)
  await must(host.userId, 'finalize_setup', { p_game_id: active.gameId })
  await must(host.userId, 'start_game', { p_game_id: active.gameId })

  const boards = await db.pg.query<{ id: string; owner_user: string; owner: string }>(
    `SELECT b.id, gp.user_id AS owner_user, gp.display_name AS owner
       FROM public.boards b JOIN public.game_players gp ON gp.id = b.owner_player_id
      WHERE b.game_id = $1 ORDER BY gp.joined_at, b.id`,
    [active.gameId],
  )
  for (const [i, b] of boards.rows.entries()) {
    if (i % 2 === 1) continue
    const sq = await db.pg.query<{ id: string }>(
      `SELECT id FROM public.board_squares WHERE board_id = $1 AND state = 'unmarked' AND selected_action_id IS NOT NULL ORDER BY row_index, col_index`,
      [b.id],
    )
    // Mark one corner square: never completes a line on its own.
    await db.rpc(b.owner_user, 'mark_square', { p_board_square_id: sq.rows[0].id })
  }

  // 2. Setup game: most submissions in, so you can add, vote and finalize.
  const setup = await makeGame('Cabin weekend', guests)
  await must(host.userId, 'start_setup', { p_game_id: setup.gameId })
  actionIdx = 20
  await seedSubmissions(setup.gameId, (ti) => (ti === 4 ? 1 : 2))

  // 3. Lobby game you can join as a new person.
  const lobby = await makeGame('Birthday dinner', guests.slice(0, 2))

  const games: DemoGameInfo[] = [
    { id: active.gameId, name: 'Friday night out', status: 'active', inviteCode: active.code },
    { id: setup.gameId, name: 'Cabin weekend', status: 'setup', inviteCode: setup.code },
    { id: lobby.gameId, name: 'Birthday dinner', status: 'lobby', inviteCode: lobby.code },
  ]
  return { identities, games }
}
