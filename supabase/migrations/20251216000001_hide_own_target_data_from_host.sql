-- The host is also a player, so being host must not reveal the hidden data
-- about themselves before reveal: the actions others wrote about them, the
-- upvotes on those actions, or the boards built from them. Board layouts and
-- marks stay private to their owner for everyone, host included (spec 8.2).

CREATE OR REPLACE FUNCTION public.can_see_target_data(p_game_id uuid, p_target_player_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_revealed(p_game_id)
    OR (
      public.is_game_member(p_game_id)
      AND public.current_player_id(p_game_id) IS DISTINCT FROM p_target_player_id
    );
$$;

DROP POLICY IF EXISTS boards_select ON public.boards;
CREATE POLICY boards_select ON public.boards
  FOR SELECT TO authenticated
  USING (
    public.is_revealed(game_id)
    OR owner_player_id = public.current_player_id(game_id)
  );

DROP POLICY IF EXISTS board_squares_select ON public.board_squares;
CREATE POLICY board_squares_select ON public.board_squares
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.boards b
      WHERE b.id = board_id
        AND (
          public.is_revealed(b.game_id)
          OR b.owner_player_id = public.current_player_id(b.game_id)
        )
    )
  );
