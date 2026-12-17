-- Game rule tests (handoff spec section 17), run with `npm run test:db`.
-- Plays a 3-player game (host, Alice, Bob) on 3x3 boards with no free space,
-- calling the same RPCs the app uses, and checks visibility through RLS.
-- Everything runs in one transaction and is rolled back.

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(69);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO authenticated;
CREATE TABLE t.ids (k text PRIMARY KEY, v uuid NOT NULL);
GRANT SELECT ON t.ids TO authenticated;

CREATE FUNCTION t.id(p_k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT v FROM t.ids WHERE k = p_k $$;

CREATE FUNCTION t.put(p_k text, p_v uuid) RETURNS uuid LANGUAGE sql AS
$$ INSERT INTO t.ids VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v RETURNING v $$;

-- Act as a user: RPCs read auth.uid() from these claims.
CREATE FUNCTION t.as_user(p_k text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config(
    'request.jwt.claims',
    json_build_object('sub', t.id(p_k), 'role', 'authenticated')::text,
    true
  );
$$;

-- Square on a board by position.
CREATE FUNCTION t.sq(p_board uuid, p_row int, p_col int) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM public.board_squares WHERE board_id = p_board AND row_index = p_row AND col_index = p_col $$;

CREATE FUNCTION t.board(p_owner text, p_target text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM public.boards WHERE owner_player_id = t.id(p_owner) AND target_player_id = t.id(p_target) $$;

CREATE FUNCTION t.score(p_player text) RETURNS int LANGUAGE sql STABLE AS
$$ SELECT score FROM public.game_players WHERE id = t.id(p_player) $$;

-- First row on a board whose squares are all unmarked.
CREATE FUNCTION t.open_row(p_board uuid) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT row_index FROM public.board_squares WHERE board_id = p_board
  GROUP BY row_index HAVING bool_and(state = 'unmarked')
  ORDER BY row_index LIMIT 1
$$;

SELECT t.put(k, gen_random_uuid()) FROM unnest(ARRAY['u_host', 'u_alice', 'u_bob']) k;
INSERT INTO auth.users (id) SELECT v FROM t.ids;

-- ---------------------------------------------------------------------------
-- Lobby and setup
-- ---------------------------------------------------------------------------
SELECT t.as_user('u_host');
SELECT t.put('game', public.create_game(
  'Rules test', NULL, 3, 3, false, 9, 2, true,
  p_display_name => 'Host'
));
SELECT t.put('host', (SELECT id FROM public.game_players WHERE game_id = t.id('game') AND user_id = t.id('u_host')));

SELECT t.as_user('u_alice');
SELECT t.put('alice', public.join_game((SELECT invite_code FROM public.games WHERE id = t.id('game')), 'Alice'));
SELECT t.as_user('u_bob');
SELECT t.put('bob', public.join_game((SELECT invite_code FROM public.games WHERE id = t.id('game')), 'Bob'));

SELECT is(
  (SELECT display_name FROM public.game_players WHERE id = t.id('host')),
  'Host', 'host keeps the display name passed to create_game'
);

SELECT t.as_user('u_host');
SELECT public.start_setup(t.id('game'));

-- 9 distinct actions per target, written by the two other players in turn.
DO $$
DECLARE
  v_target text;
  v_authors text[];
  i int;
BEGIN
  FOREACH v_target IN ARRAY ARRAY['host', 'alice', 'bob'] LOOP
    v_authors := ARRAY(SELECT x FROM unnest(ARRAY['host', 'alice', 'bob']) x WHERE x <> v_target);
    FOR i IN 1..9 LOOP
      PERFORM t.as_user('u_' || v_authors[1 + i % 2]);
      PERFORM public.submit_action(
        t.id('game'), t.id(v_target),
        'action ' || md5(v_target || i::text)
      );
    END LOOP;
  END LOOP;
END $$;

-- 17.2 Submission and upvote rules
SELECT t.as_user('u_alice');
SELECT throws_ok(
  $$ SELECT public.submit_action(t.id('game'), t.id('alice'), 'something about me') $$,
  'Cannot submit actions for yourself',
  'a target cannot submit an action for themselves'
);
SELECT throws_ok(
  $$ SELECT public.upvote_submission((SELECT id FROM public.action_submissions WHERE target_player_id = t.id('alice') LIMIT 1)) $$,
  'Target cannot vote on their own actions',
  'a target cannot upvote actions about themselves'
);
SELECT throws_ok(
  $$ SELECT public.upvote_submission((SELECT id FROM public.action_submissions WHERE submitted_by_player_id = t.id('alice') LIMIT 1)) $$,
  'Self-upvote not allowed',
  'self-upvote is blocked when the setting is off'
);
SELECT t.put('voted_sub', (
  SELECT id FROM public.action_submissions
  WHERE target_player_id = t.id('bob') AND submitted_by_player_id = t.id('host') LIMIT 1
));
SELECT public.upvote_submission(t.id('voted_sub'));
SELECT public.upvote_submission(t.id('voted_sub'));
SELECT is(
  (SELECT count(*)::int FROM public.action_upvotes WHERE submission_id = t.id('voted_sub')),
  1, 'a voter can upvote a submission only once'
);
SELECT is(
  (SELECT vote_count::int FROM public.get_setup_feed(t.id('game')) WHERE id = t.id('voted_sub')),
  1, 'setup feed aggregates upvote counts'
);

-- 17.1 Visibility during setup
SET LOCAL ROLE authenticated;
SELECT t.as_user('u_alice');
SELECT is(
  (SELECT count(*)::int FROM public.action_submissions WHERE target_player_id = t.id('alice')),
  0, 'a player cannot see submissions about themselves'
);
SELECT is(
  (SELECT count(*)::int FROM public.action_submissions WHERE target_player_id = t.id('bob')),
  9, 'a player can see submissions about other players'
);
SELECT is(
  (SELECT count(*)::int FROM public.action_upvotes u
   JOIN public.action_submissions s ON s.id = u.submission_id
   WHERE s.target_player_id = t.id('alice')),
  0, 'a player cannot see upvotes on submissions about themselves'
);
SELECT t.as_user('u_host');
SELECT is(
  (SELECT count(*)::int FROM public.action_submissions WHERE target_player_id = t.id('host')),
  0, 'the host cannot see submissions about themselves'
);
SELECT is(
  (SELECT count(*)::int FROM public.action_submissions WHERE target_player_id = t.id('alice')),
  9, 'the host can see submissions about other players'
);
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 17.3 Board generation
-- ---------------------------------------------------------------------------
SELECT t.as_user('u_host');
SELECT public.start_game(t.id('game'));

SELECT is(
  (SELECT status FROM public.games WHERE id = t.id('game')), 'active', 'game is active after start'
);
SELECT is(
  (SELECT count(*)::int FROM public.boards WHERE game_id = t.id('game')),
  6, 'N players get N*(N-1) boards'
);
SELECT is(
  (SELECT count(*)::int FROM public.boards WHERE game_id = t.id('game') AND owner_player_id = target_player_id),
  0, 'no board has the same owner and target'
);
SELECT is(
  (SELECT count(*)::int FROM (
     SELECT b.target_player_id, array_agg(bs.selected_action_id ORDER BY bs.selected_action_id) AS acts
     FROM public.boards b JOIN public.board_squares bs ON bs.board_id = b.id
     WHERE b.game_id = t.id('game')
     GROUP BY b.id, b.target_player_id
   ) x GROUP BY target_player_id HAVING count(DISTINCT acts) <> 1),
  NULL, 'every board for a target holds the same selected actions'
);
SELECT ok(
  (SELECT count(DISTINCT layout) = 2 FROM (
     SELECT array_agg(bs.selected_action_id ORDER BY bs.row_index, bs.col_index) AS layout
     FROM public.boards b JOIN public.board_squares bs ON bs.board_id = b.id
     WHERE b.target_player_id = t.id('bob')
     GROUP BY b.id
   ) x),
  'each observer gets a different layout for the same target'
);
SELECT is(
  (SELECT count(*)::int FROM public.board_squares bs JOIN public.boards b ON b.id = bs.board_id
   WHERE b.game_id = t.id('game') AND (bs.state <> 'unmarked' OR bs.selected_action_id IS NULL)),
  0, 'with no free space every square starts unmarked with an action'
);
SELECT is(
  (SELECT guesses_remaining FROM public.game_players WHERE id = t.id('bob')),
  2, 'players start with guesses_per_target guesses'
);

-- 17.1 Visibility during play
SET LOCAL ROLE authenticated;
SELECT t.as_user('u_alice');
SELECT is(
  (SELECT count(*)::int FROM public.selected_actions WHERE target_player_id = t.id('alice')),
  0, 'a player cannot see selected actions about themselves'
);
SELECT is(
  (SELECT count(*)::int FROM public.boards WHERE owner_player_id = t.id('bob')),
  0, 'a player cannot see boards owned by others'
);
SELECT is(
  (SELECT count(*)::int FROM public.board_squares bs JOIN public.boards b ON b.id = bs.board_id
   WHERE b.owner_player_id = t.id('bob')),
  0, 'a player cannot see squares on boards owned by others'
);
SELECT t.as_user('u_host');
SELECT is(
  (SELECT count(*)::int FROM public.selected_actions WHERE target_player_id = t.id('host')),
  0, 'the host cannot see selected actions about themselves'
);
SELECT is(
  (SELECT count(*)::int FROM public.boards WHERE target_player_id = t.id('host')),
  0, 'the host cannot see boards about themselves'
);
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 17.4 Marking
-- ---------------------------------------------------------------------------
SELECT t.as_user('u_bob');
SELECT throws_ok(
  format('SELECT public.mark_square(%L)', t.sq(t.board('alice', 'host'), 0, 0)),
  'Not your board', 'a player cannot mark a square on someone else''s board'
);

-- ---------------------------------------------------------------------------
-- 17.6 Guesses: the target guesses, observers answer
-- ---------------------------------------------------------------------------
-- Bob is the target; Alice and the host observe him.
SELECT t.put('x_square', t.sq(t.board('alice', 'bob'), 0, 0));
SELECT t.put('x_action', (SELECT selected_action_id FROM public.board_squares WHERE id = t.id('x_square')));

SELECT t.as_user('u_bob');
SELECT t.put('g1', public.submit_guess(t.id('game'), 'I order fries'));
SELECT is(
  (SELECT guesses_remaining FROM public.game_players WHERE id = t.id('bob')),
  1, 'a guess uses one of the target''s guesses'
);
SELECT throws_ok(
  format('SELECT public.submit_guess(%L, %L)', t.id('game'), 'another'),
  'Wait for your last guess to be answered', 'a target has one open guess at a time'
);

SELECT t.as_user('u_alice');
SELECT is(
  public.confirm_guess(t.id('g1'), t.id('x_square')),
  'correct_pre_action', 'an observer confirms a guess nobody has marked as pre-action'
);
SELECT is(
  (SELECT count(*)::int FROM public.board_squares WHERE selected_action_id = t.id('x_action') AND state <> 'locked'),
  0, 'a correct pre-action guess locks the action on every board'
);
SELECT is(t.score('bob'), 1, 'a correct pre-action guess awards the target a point');

SELECT t.as_user('u_host');
SELECT throws_ok(
  format('SELECT public.mark_square(%L)',
    (SELECT bs.id FROM public.board_squares bs
     WHERE bs.board_id = t.board('host', 'bob') AND bs.selected_action_id = t.id('x_action'))),
  'Square cannot be marked', 'a locked square cannot be marked'
);

-- Incorrect guess: needs every observer to say it is not on their board.
SELECT t.as_user('u_bob');
SELECT t.put('g2', public.submit_guess(t.id('game'), 'I sing karaoke'));
SELECT t.as_user('u_alice');
SELECT is(public.decline_guess(t.id('g2')), 'pending', 'one observer declining leaves the guess open');
SELECT t.as_user('u_host');
SELECT is(public.decline_guess(t.id('g2')), 'incorrect', 'the guess is incorrect once every observer declines');
SELECT is(t.score('bob'), 1, 'an incorrect guess does not change the target''s score');
SELECT is(
  (SELECT count(*)::int FROM public.board_squares bs JOIN public.boards b ON b.id = bs.board_id
   WHERE b.target_player_id = t.id('bob') AND bs.state = 'locked'),
  2, 'an incorrect guess locks nothing'
);
SELECT t.as_user('u_bob');
SELECT throws_ok(
  format('SELECT public.submit_guess(%L, %L)', t.id('game'), 'one more'),
  'No guesses remaining', 'a target with no guesses left cannot guess again'
);

-- Post-action guess (Alice is the target): the host has already marked it,
-- and Bob, who has not, confirms it.
SELECT t.as_user('u_host');
SELECT t.put('w_action', (SELECT selected_action_id FROM public.board_squares WHERE id = t.sq(t.board('host', 'alice'), 2, 2)));
SELECT public.mark_square(t.sq(t.board('host', 'alice'), 2, 2));
SELECT t.as_user('u_alice');
SELECT t.put('g3', public.submit_guess(t.id('game'), 'I spill a drink'));
SELECT t.as_user('u_bob');
SELECT is(
  public.confirm_guess(t.id('g3'),
    (SELECT id FROM public.board_squares WHERE board_id = t.board('bob', 'alice') AND selected_action_id = t.id('w_action'))),
  'correct_post_action',
  'a guess confirmed by a player who has not marked it is post-action when someone else has'
);
SELECT is(
  (SELECT state FROM public.board_squares WHERE id = t.sq(t.board('host', 'alice'), 2, 2)),
  'marked', 'a post-action guess keeps existing marks'
);
SELECT is(
  (SELECT state FROM public.board_squares WHERE board_id = t.board('bob', 'alice') AND selected_action_id = t.id('w_action')),
  'locked', 'a post-action guess locks squares not yet marked'
);
SELECT is(t.score('alice'), 0, 'a post-action guess gives the target no point');
SELECT is(t.score('bob'), 1, 'confirming a guess costs the confirming player nothing');
SELECT throws_ok(
  format('SELECT public.name_giveaway(%L, %L)', t.id('g3'), t.id('host')),
  'Only the player who guessed can name the giveaway', 'only the target names the giveaway player'
);
SELECT t.as_user('u_alice');
SELECT throws_ok(
  format('SELECT public.submit_guess(%L, %L)', t.id('game'), 'next'),
  'Name who gave away your last guess first', 'the target names the giveaway before guessing again'
);
SELECT public.name_giveaway(t.id('g3'), t.id('bob'));
SELECT is(t.score('bob'), 0, 'the named giveaway player takes the giveaway penalty');

-- An incorrect guess on an action does not block a later correct guess of it
-- (the host is the target; the action sits outside Alice's winning lines below).
SELECT t.put('z_action', (SELECT selected_action_id FROM public.board_squares WHERE id = t.sq(t.board('alice', 'host'), 2, 2)));
SELECT t.put('z_square', (SELECT id FROM public.board_squares WHERE board_id = t.board('bob', 'host') AND selected_action_id = t.id('z_action')));
SELECT t.as_user('u_host');
SELECT t.put('g4', public.submit_guess(t.id('game'), 'something vague'));
SELECT throws_ok(
  format('SELECT public.decline_guess(%L)', t.id('g4')),
  'Only players with a board about this target can answer', 'a target cannot answer their own guess'
);
SELECT t.as_user('u_alice');
SELECT public.decline_guess(t.id('g4'));
SELECT t.as_user('u_bob');
SELECT public.decline_guess(t.id('g4'));
SELECT t.as_user('u_host');
SELECT t.put('g5', public.submit_guess(t.id('game'), 'the real one'));
SELECT t.as_user('u_bob');
SELECT is(
  public.confirm_guess(t.id('g5'), t.id('z_square')),
  'correct_pre_action', 'a correct guess still counts on an action that had an incorrect guess'
);

-- ---------------------------------------------------------------------------
-- Host corrections (spec 12.5)
-- ---------------------------------------------------------------------------
-- An action about Alice that nobody has marked or locked yet.
SELECT t.put('v_action', (
  SELECT selected_action_id FROM public.board_squares
  WHERE board_id = t.board('bob', 'alice') AND state = 'unmarked'
    AND selected_action_id <> t.id('w_action')
  ORDER BY row_index, col_index LIMIT 1
));
SELECT t.put('host_action', (SELECT selected_action_id FROM public.board_squares WHERE id = t.sq(t.board('alice', 'host'), 1, 1)));

SELECT t.as_user('u_alice');
SELECT throws_ok(
  format('SELECT public.admin_lock_action(%L)', t.id('v_action')),
  'Admin only', 'only the host can lock an action'
);
SELECT throws_ok(
  format('SELECT public.admin_adjust_score(%L, %L, 5)', t.id('game'), t.id('alice')),
  'Admin only', 'only the host can adjust scores'
);

SELECT t.as_user('u_host');
SELECT throws_ok(
  format('SELECT public.admin_lock_action(%L)', t.id('host_action')),
  'Cannot change actions about yourself', 'the host cannot lock actions about themselves'
);
SELECT lives_ok(
  format('SELECT public.admin_lock_action(%L, %L)', t.id('v_action'), 'happened before the game'),
  'the host can lock an action about another player'
);
SELECT is(
  (SELECT global_state || '/' || locked_reason FROM public.selected_actions WHERE id = t.id('v_action')),
  'locked/admin', 'a host lock marks the action locked by admin'
);
SELECT is(
  (SELECT count(*)::int FROM public.board_squares WHERE selected_action_id = t.id('v_action') AND state <> 'locked'),
  0, 'a host lock locks the action on every board'
);
SELECT lives_ok(
  format('SELECT public.admin_unlock_action(%L)', t.id('v_action')),
  'the host can unlock an action'
);
SELECT is(
  (SELECT count(*)::int FROM public.board_squares WHERE selected_action_id = t.id('v_action') AND state <> 'unmarked'),
  0, 'unlocking returns the action''s squares to unmarked'
);
SELECT throws_ok(
  format('SELECT public.admin_unlock_action(%L)', t.id('v_action')),
  'Action is not locked', 'unlocking an action that is not locked fails'
);
SELECT throws_ok(
  format('SELECT public.admin_adjust_score(%L, %L, 0)', t.id('game'), t.id('bob')),
  'Points must not be zero', 'a score adjustment must change the score'
);
SELECT throws_ok(
  format('SELECT public.admin_adjust_score(%L, %L, 2)', t.id('game'), gen_random_uuid()),
  'Player not in this game', 'the host can only adjust scores of players in their game'
);
SELECT public.admin_adjust_score(t.id('game'), t.id('bob'), 2, 'late bonus');
SELECT is(t.score('bob'), 2, 'a score adjustment changes the player''s score');
SELECT public.admin_adjust_score(t.id('game'), t.id('bob'), -2, 'undo bonus');

-- ---------------------------------------------------------------------------
-- 17.5 Fringo claims
-- ---------------------------------------------------------------------------
-- Alice on her board about the host: fill row 0 and column 0 so (0,0) completes both.
SELECT t.as_user('u_alice');
SELECT public.mark_square(t.sq(t.board('alice', 'host'), r, c))
FROM (VALUES (0, 1), (0, 2), (1, 0), (2, 0)) v(r, c);
SELECT is(
  public.mark_square(t.sq(t.board('alice', 'host'), 0, 0)) -> 'fringo' ->> 'reason',
  'multi_fringo', 'one square completing a row and a column is a multi-Fringo'
);
SELECT is(t.score('alice'), 3, 'a multi-Fringo awards multi_fringo_points');
SELECT is(
  (SELECT count(*)::int FROM public.boards WHERE target_player_id = t.id('host') AND state <> 'target_claimed'),
  0, 'a claim closes every board for that target'
);
SELECT t.as_user('u_bob');
SELECT throws_ok(
  format('SELECT public.mark_square(%L)', t.sq(t.board('bob', 'host'), 0, 0)),
  'Board not active', 'no one can mark a board after its target is claimed'
);

-- Alice opens a guess; Bob's claim on her below voids it and refunds it.
SELECT t.as_user('u_alice');
SELECT t.put('g6', public.submit_guess(t.id('game'), 'left open'));
SELECT t.as_user('u_bob');

-- Bob completes a single row on his board about Alice.
SELECT public.mark_square(t.sq(t.board('bob', 'alice'), t.open_row(t.board('bob', 'alice')), 0));
SELECT public.mark_square(t.sq(t.board('bob', 'alice'), (SELECT row_index FROM public.board_squares WHERE board_id = t.board('bob', 'alice') AND state = 'marked'), 1));
SELECT is(
  public.mark_square(t.sq(t.board('bob', 'alice'), (SELECT row_index FROM public.board_squares WHERE board_id = t.board('bob', 'alice') AND state = 'marked' LIMIT 1), 2)) -> 'fringo' ->> 'reason',
  'fringo', 'a completed row claims the target for normal points'
);
SELECT is(t.score('bob'), 1, 'a normal Fringo awards normal_fringo_points');
SELECT is(
  (SELECT result FROM public.guesses WHERE id = t.id('g6')),
  'void', 'a claim voids the target''s open guess'
);
SELECT is(
  (SELECT guesses_remaining FROM public.game_players WHERE id = t.id('alice')),
  1, 'a voided guess is refunded'
);

-- The host claims Bob, the last unclaimed target.
SELECT t.as_user('u_host');
SELECT public.mark_square(t.sq(t.board('host', 'bob'), t.open_row(t.board('host', 'bob')), 0));
SELECT public.mark_square(t.sq(t.board('host', 'bob'), (SELECT row_index FROM public.board_squares WHERE board_id = t.board('host', 'bob') AND state = 'marked'), 1));
SELECT public.mark_square(t.sq(t.board('host', 'bob'), (SELECT row_index FROM public.board_squares WHERE board_id = t.board('host', 'bob') AND state = 'marked' LIMIT 1), 2));

-- ---------------------------------------------------------------------------
-- 17.7 End and reveal
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT status FROM public.games WHERE id = t.id('game')),
  'ended', 'the game ends when every target is claimed'
);
SELECT is(
  (SELECT count(*)::int FROM public.game_players gp
   WHERE gp.game_id = t.id('game')
     AND gp.score <> (SELECT coalesce(sum(points), 0) FROM public.score_events se WHERE se.player_id = gp.id)),
  0, 'every player''s score matches their score ledger'
);

SELECT public.reveal_game(t.id('game'));
SET LOCAL ROLE authenticated;
SELECT t.as_user('u_alice');
SELECT is(
  (SELECT count(*)::int FROM public.selected_actions WHERE target_player_id = t.id('alice')),
  9, 'after reveal a player sees the actions about themselves'
);
SELECT is(
  (SELECT count(*)::int FROM public.boards WHERE game_id = t.id('game')),
  6, 'after reveal a player sees every board'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
