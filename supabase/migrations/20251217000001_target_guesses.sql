-- Targets make their own guesses.
--
-- Before: an observer long-pressed a square to report that the target had
-- guessed it, so the target's opponents decided whether a guess happened at
-- all, and the giveaway penalty fell on whoever reported.
--
-- Now:
-- 1. The target types a guess (submit_guess). It uses one of their guesses.
-- 2. Every observer of that target is asked about it. Every board for a target
--    holds the same actions, so one observer is enough to settle a match:
--    the first who taps the matching square (confirm_guess) makes it correct.
--    The server decides "before" or "after the action" from marks on every
--    board. A guess is incorrect only once every observer has said it is not
--    on their board (decline_guess), so a single honest observer is enough.
-- 3. After a correct post-action guess, the target names who gave it away
--    (name_giveaway), or nobody. That player takes the giveaway penalty.
-- 4. The host can still mark a pending guess incorrect (resolve_guess) when an
--    observer never answers, but not a guess about themselves.
-- 5. When a target is claimed, their pending guesses are voided and refunded.

DROP FUNCTION IF EXISTS public.report_guess(uuid, text);

ALTER TABLE public.guesses
  DROP CONSTRAINT IF EXISTS guesses_reporter_not_target;
-- guessed_by_player_id is the target again, as in the original schema.
UPDATE public.guesses SET guessed_by_player_id = target_player_id
WHERE guessed_by_player_id <> target_player_id;
ALTER TABLE public.guesses
  ADD CONSTRAINT guesses_guesser_is_target CHECK (target_player_id = guessed_by_player_id);

ALTER TABLE public.guesses
  ADD COLUMN IF NOT EXISTS giveaway_decided_at timestamptz;
-- Existing post-action guesses already applied their penalty.
UPDATE public.guesses SET giveaway_decided_at = coalesce(resolved_at, now())
WHERE result = 'correct_post_action';

CREATE TABLE public.guess_declines (
  guess_id uuid NOT NULL REFERENCES public.guesses(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES public.game_players(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guess_id, player_id)
);
ALTER TABLE public.guess_declines ENABLE ROW LEVEL SECURITY;

CREATE POLICY guess_declines_select ON public.guess_declines
  FOR SELECT TO authenticated
  USING (
    player_id = public.current_player_id(
      (SELECT g.game_id FROM public.guesses g WHERE g.id = guess_id)
    )
  );
GRANT SELECT ON public.guess_declines TO authenticated;
GRANT ALL ON public.guess_declines TO service_role;

-- Observers who still count for a target: owners of its active boards who are
-- still in the game.
CREATE OR REPLACE FUNCTION public.guess_observer_ids(p_game_id uuid, p_target_player_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.owner_player_id
  FROM public.boards b
  JOIN public.game_players gp ON gp.id = b.owner_player_id
  WHERE b.game_id = p_game_id
    AND b.target_player_id = p_target_player_id
    AND b.state = 'active'
    AND gp.status = 'active';
$$;

-- ---------------------------------------------------------------------------
-- submit_guess: the target guesses an action about themselves
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_guess(
  p_game_id uuid,
  p_guess_text text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_player_id uuid;
  v_guess_id uuid;
BEGIN
  v_player_id := public.current_player_id(p_game_id);

  IF v_player_id IS NULL THEN
    RAISE EXCEPTION 'Not a game member';
  END IF;

  IF (SELECT status FROM public.games WHERE id = p_game_id) <> 'active' THEN
    RAISE EXCEPTION 'Game not active';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.target_claims
    WHERE game_id = p_game_id AND target_player_id = v_player_id
  ) THEN
    RAISE EXCEPTION 'You have already been claimed';
  END IF;

  IF coalesce((
    SELECT guesses_remaining FROM public.game_players WHERE id = v_player_id
  ), 0) <= 0 THEN
    RAISE EXCEPTION 'No guesses remaining';
  END IF;

  IF length(trim(coalesce(p_guess_text, ''))) < 1 THEN
    RAISE EXCEPTION 'Guess text required';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.guesses
    WHERE game_id = p_game_id AND target_player_id = v_player_id AND result = 'pending'
  ) THEN
    RAISE EXCEPTION 'Wait for your last guess to be answered';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.guesses
    WHERE game_id = p_game_id AND target_player_id = v_player_id
      AND result = 'correct_post_action' AND giveaway_decided_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Name who gave away your last guess first';
  END IF;

  INSERT INTO public.guesses (game_id, target_player_id, guessed_by_player_id, guess_text)
  VALUES (p_game_id, v_player_id, v_player_id, trim(p_guess_text))
  RETURNING id INTO v_guess_id;

  UPDATE public.game_players
  SET guesses_remaining = guesses_remaining - 1
  WHERE id = v_player_id;

  RETURN v_guess_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- confirm_guess: an observer taps the square that matches the target's guess
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_guess(
  p_guess_id uuid,
  p_board_square_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guess public.guesses%ROWTYPE;
  v_square public.board_squares%ROWTYPE;
  v_board public.boards%ROWTYPE;
  v_action public.selected_actions%ROWTYPE;
  v_settings public.game_settings%ROWTYPE;
  v_player_id uuid;
  v_marked_count int;
  v_result text;
BEGIN
  SELECT * INTO v_guess FROM public.guesses WHERE id = p_guess_id FOR UPDATE;
  IF v_guess.id IS NULL THEN
    RAISE EXCEPTION 'Guess not found';
  END IF;
  IF v_guess.result <> 'pending' THEN
    RAISE EXCEPTION 'Guess already answered';
  END IF;

  IF (SELECT status FROM public.games WHERE id = v_guess.game_id) <> 'active' THEN
    RAISE EXCEPTION 'Game not active';
  END IF;

  SELECT * INTO v_square FROM public.board_squares WHERE id = p_board_square_id;
  SELECT * INTO v_board FROM public.boards WHERE id = v_square.board_id;
  v_player_id := public.current_player_id(v_guess.game_id);

  IF v_board.id IS NULL OR v_player_id IS NULL OR v_board.owner_player_id <> v_player_id THEN
    RAISE EXCEPTION 'Not your board';
  END IF;
  IF v_board.target_player_id <> v_guess.target_player_id THEN
    RAISE EXCEPTION 'That board is about someone else';
  END IF;
  IF v_board.state <> 'active' THEN
    RAISE EXCEPTION 'Board not active';
  END IF;
  IF v_square.selected_action_id IS NULL THEN
    RAISE EXCEPTION 'No action on this square';
  END IF;

  SELECT * INTO v_action FROM public.selected_actions WHERE id = v_square.selected_action_id;
  IF v_action.global_state = 'locked' THEN
    RAISE EXCEPTION 'That action is already locked';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.guesses
    WHERE matched_selected_action_id = v_action.id
      AND result IN ('correct_pre_action', 'correct_post_action')
  ) THEN
    RAISE EXCEPTION 'That action was already guessed';
  END IF;

  SELECT * INTO v_settings FROM public.game_settings WHERE game_id = v_guess.game_id;

  SELECT count(*) INTO v_marked_count
  FROM public.board_squares
  WHERE selected_action_id = v_action.id AND state IN ('marked', 'winning');

  v_result := CASE WHEN v_marked_count > 0 THEN 'correct_post_action' ELSE 'correct_pre_action' END;

  UPDATE public.guesses
  SET result = v_result,
      matched_selected_action_id = v_action.id,
      resolved_at = now(),
      resolved_by_player_id = v_player_id
  WHERE id = p_guess_id;

  UPDATE public.board_squares
  SET state = 'locked', locked_at = now()
  WHERE selected_action_id = v_action.id AND state = 'unmarked';

  IF v_result = 'correct_pre_action' THEN
    UPDATE public.selected_actions
    SET global_state = 'locked', locked_reason = 'pre_action_guess', locked_at = now()
    WHERE id = v_action.id;

    PERFORM public.apply_score_event(
      v_guess.game_id, v_guess.target_player_id,
      v_settings.pre_action_guess_points, 'pre_action_guess',
      v_guess.target_player_id, v_action.id, NULL, p_guess_id, NULL
    );
  END IF;
  -- correct_post_action: the target names the giveaway player next.

  RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- decline_guess: an observer says the guess is not on their board
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decline_guess(p_guess_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guess public.guesses%ROWTYPE;
  v_player_id uuid;
BEGIN
  SELECT * INTO v_guess FROM public.guesses WHERE id = p_guess_id FOR UPDATE;
  IF v_guess.id IS NULL THEN
    RAISE EXCEPTION 'Guess not found';
  END IF;
  IF v_guess.result <> 'pending' THEN
    RAISE EXCEPTION 'Guess already answered';
  END IF;

  v_player_id := public.current_player_id(v_guess.game_id);
  IF v_player_id IS NULL OR v_player_id NOT IN (
    SELECT public.guess_observer_ids(v_guess.game_id, v_guess.target_player_id)
  ) THEN
    RAISE EXCEPTION 'Only players with a board about this target can answer';
  END IF;

  INSERT INTO public.guess_declines (guess_id, player_id)
  VALUES (p_guess_id, v_player_id)
  ON CONFLICT DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM public.guess_observer_ids(v_guess.game_id, v_guess.target_player_id) o(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.guess_declines d WHERE d.guess_id = p_guess_id AND d.player_id = o.id
    )
  ) THEN
    UPDATE public.guesses
    SET result = 'incorrect', resolved_at = now(), resolved_by_player_id = v_player_id
    WHERE id = p_guess_id;
    RETURN 'incorrect';
  END IF;

  RETURN 'pending';
END;
$$;

-- ---------------------------------------------------------------------------
-- name_giveaway: after a correct post-action guess, the target names who gave
-- it away (or nobody, with NULL)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.name_giveaway(
  p_guess_id uuid,
  p_giveaway_player_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guess public.guesses%ROWTYPE;
  v_settings public.game_settings%ROWTYPE;
BEGIN
  SELECT * INTO v_guess FROM public.guesses WHERE id = p_guess_id FOR UPDATE;
  IF v_guess.id IS NULL THEN
    RAISE EXCEPTION 'Guess not found';
  END IF;
  IF public.current_player_id(v_guess.game_id) IS DISTINCT FROM v_guess.target_player_id THEN
    RAISE EXCEPTION 'Only the player who guessed can name the giveaway';
  END IF;
  IF v_guess.result <> 'correct_post_action' OR v_guess.giveaway_decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'No giveaway to name for this guess';
  END IF;

  IF p_giveaway_player_id IS NOT NULL THEN
    IF p_giveaway_player_id = v_guess.target_player_id OR NOT EXISTS (
      SELECT 1 FROM public.game_players
      WHERE id = p_giveaway_player_id AND game_id = v_guess.game_id
    ) THEN
      RAISE EXCEPTION 'Pick another player in this game';
    END IF;

    SELECT * INTO v_settings FROM public.game_settings WHERE game_id = v_guess.game_id;
    PERFORM public.apply_score_event(
      v_guess.game_id, p_giveaway_player_id,
      v_settings.giveaway_penalty_points, 'giveaway_penalty',
      v_guess.target_player_id, v_guess.matched_selected_action_id, NULL, p_guess_id, NULL
    );
  END IF;

  UPDATE public.guesses
  SET accused_giveaway_player_id = p_giveaway_player_id, giveaway_decided_at = now()
  WHERE id = p_guess_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- resolve_guess: host fallback, now only for marking a pending guess incorrect
-- (e.g. an observer is away and never answers)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.resolve_guess(uuid, text, uuid, uuid);
CREATE FUNCTION public.resolve_guess(p_guess_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guess public.guesses%ROWTYPE;
BEGIN
  SELECT * INTO v_guess FROM public.guesses WHERE id = p_guess_id FOR UPDATE;
  IF v_guess.id IS NULL OR v_guess.result <> 'pending' THEN
    RAISE EXCEPTION 'Guess already answered';
  END IF;
  IF NOT public.is_admin(v_guess.game_id) THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF public.current_player_id(v_guess.game_id) = v_guess.target_player_id THEN
    RAISE EXCEPTION 'Cannot resolve your own guess';
  END IF;

  UPDATE public.guesses
  SET result = 'incorrect', resolved_at = now(),
      resolved_by_player_id = public.current_player_id(v_guess.game_id)
  WHERE id = p_guess_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- A claimed target's pending guesses can no longer be answered: void and refund.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.void_guesses_on_claim()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count int;
BEGIN
  UPDATE public.guesses
  SET result = 'void', resolved_at = now()
  WHERE game_id = NEW.game_id AND target_player_id = NEW.target_player_id AND result = 'pending';
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count > 0 THEN
    UPDATE public.game_players
    SET guesses_remaining = guesses_remaining + v_count
    WHERE id = NEW.target_player_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS void_guesses_on_claim ON public.target_claims;
CREATE TRIGGER void_guesses_on_claim
  AFTER INSERT ON public.target_claims
  FOR EACH ROW EXECUTE FUNCTION public.void_guesses_on_claim();

GRANT EXECUTE ON FUNCTION
  public.submit_guess(uuid, text),
  public.confirm_guess(uuid, uuid),
  public.decline_guess(uuid),
  public.name_giveaway(uuid, uuid),
  public.resolve_guess(uuid)
TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
