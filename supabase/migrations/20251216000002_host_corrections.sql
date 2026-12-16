-- Host corrections (spec 4.9 and 12.5): lock or unlock an action by hand, and
-- adjust a player's score. Hosts can only act on actions about other players,
-- since they cannot see the actions about themselves.

CREATE OR REPLACE FUNCTION public.admin_lock_action(
  p_selected_action_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action public.selected_actions%ROWTYPE;
BEGIN
  SELECT * INTO v_action FROM public.selected_actions WHERE id = p_selected_action_id;
  IF v_action.id IS NULL THEN
    RAISE EXCEPTION 'Action not found';
  END IF;
  IF NOT public.is_admin(v_action.game_id) THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF v_action.target_player_id = public.current_player_id(v_action.game_id) THEN
    RAISE EXCEPTION 'Cannot change actions about yourself';
  END IF;
  IF (SELECT status FROM public.games WHERE id = v_action.game_id) <> 'active' THEN
    RAISE EXCEPTION 'Game not active';
  END IF;
  IF v_action.global_state = 'locked' THEN
    RAISE EXCEPTION 'Action already locked';
  END IF;

  UPDATE public.selected_actions
  SET global_state = 'locked', locked_reason = 'admin', locked_at = now()
  WHERE id = v_action.id;

  UPDATE public.board_squares
  SET state = 'locked', locked_at = now()
  WHERE selected_action_id = v_action.id AND state = 'unmarked';

  PERFORM public.log_event(
    v_action.game_id,
    public.current_player_id(v_action.game_id),
    'admin_lock_action',
    jsonb_build_object('selected_action_id', v_action.id, 'reason', p_reason),
    'admin'
  );
END;
$$;

-- Unlocks the action and every locked square for it, including squares a
-- post-action guess locked. Scores are not changed: use admin_adjust_score.
CREATE OR REPLACE FUNCTION public.admin_unlock_action(p_selected_action_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action public.selected_actions%ROWTYPE;
  v_squares int;
BEGIN
  SELECT * INTO v_action FROM public.selected_actions WHERE id = p_selected_action_id;
  IF v_action.id IS NULL THEN
    RAISE EXCEPTION 'Action not found';
  END IF;
  IF NOT public.is_admin(v_action.game_id) THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF v_action.target_player_id = public.current_player_id(v_action.game_id) THEN
    RAISE EXCEPTION 'Cannot change actions about yourself';
  END IF;
  IF (SELECT status FROM public.games WHERE id = v_action.game_id) <> 'active' THEN
    RAISE EXCEPTION 'Game not active';
  END IF;

  UPDATE public.board_squares
  SET state = 'unmarked', locked_at = NULL
  WHERE selected_action_id = v_action.id AND state = 'locked';
  GET DIAGNOSTICS v_squares = ROW_COUNT;

  IF v_action.global_state <> 'locked' AND v_squares = 0 THEN
    RAISE EXCEPTION 'Action is not locked';
  END IF;

  UPDATE public.selected_actions
  SET global_state = 'active', locked_reason = NULL, locked_at = NULL
  WHERE id = v_action.id AND global_state = 'locked';

  PERFORM public.log_event(
    v_action.game_id,
    public.current_player_id(v_action.game_id),
    'admin_unlock_action',
    jsonb_build_object('selected_action_id', v_action.id),
    'admin'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_adjust_score(
  p_game_id uuid,
  p_player_id uuid,
  p_points integer,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin(p_game_id) THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.game_players WHERE id = p_player_id AND game_id = p_game_id
  ) THEN
    RAISE EXCEPTION 'Player not in this game';
  END IF;
  IF coalesce(p_points, 0) = 0 THEN
    RAISE EXCEPTION 'Points must not be zero';
  END IF;
  IF (SELECT status FROM public.games WHERE id = p_game_id) NOT IN ('active', 'ended') THEN
    RAISE EXCEPTION 'Scores can only be adjusted during or after play';
  END IF;

  RETURN public.apply_score_event(
    p_game_id, p_player_id, p_points, 'admin_adjustment',
    NULL, NULL, NULL, NULL, nullif(trim(p_note), '')
  );
END;
$$;

