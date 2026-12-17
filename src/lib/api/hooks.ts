import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { getCurrentUserId } from '@/lib/supabase'

export const queryKeys = {
  game: (id: string) => ['game', id] as const,
  settings: (id: string) => ['game-settings', id] as const,
  players: (id: string) => ['players', id] as const,
  currentPlayer: (gameId: string, userId: string) => ['current-player', gameId, userId] as const,
  setupFeed: (id: string) => ['setup-feed', id] as const,
  setupProgress: (id: string) => ['setup-progress', id] as const,
  myBoards: (gameId: string, playerId: string) => ['my-boards', gameId, playerId] as const,
  board: (id: string) => ['board', id] as const,
  scores: (id: string) => ['scores', id] as const,
  claims: (id: string) => ['claims', id] as const,
  guesses: (id: string) => ['guesses', id] as const,
  guessDeclines: (id: string) => ['guess-declines', id] as const,
  revealBoards: (id: string) => ['reveal-boards', id] as const,
  revealSubmissions: (id: string) => ['reveal-submissions', id] as const,
  selectedActions: (id: string) => ['selected-actions', id] as const,
}

export function useGame(gameId: string) {
  return useQuery({
    queryKey: queryKeys.game(gameId),
    queryFn: () => api.getGame(gameId),
    enabled: !!gameId,
  })
}

export function useGameSettings(gameId: string) {
  return useQuery({
    queryKey: queryKeys.settings(gameId),
    queryFn: () => api.getGameSettings(gameId),
    enabled: !!gameId,
  })
}

export function usePlayers(gameId: string) {
  return useQuery({
    queryKey: queryKeys.players(gameId),
    queryFn: () => api.getPlayers(gameId),
    enabled: !!gameId,
  })
}

function useAuthUserId() {
  return useQuery({
    queryKey: ['auth', 'userId'],
    queryFn: getCurrentUserId,
  })
}

export function useCurrentPlayer(gameId: string) {
  const { data: userId } = useAuthUserId()
  return useQuery({
    queryKey: queryKeys.currentPlayer(gameId, userId ?? ''),
    queryFn: () => api.getCurrentPlayer(gameId, userId!),
    enabled: !!gameId && !!userId,
  })
}

export function useSetupFeed(gameId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.setupFeed(gameId),
    queryFn: () => api.getSetupFeed(gameId),
    enabled: !!gameId && enabled,
  })
}

export function useSetupProgress(gameId: string) {
  return useQuery({
    queryKey: queryKeys.setupProgress(gameId),
    queryFn: () => api.getSetupProgress(gameId),
    enabled: !!gameId,
  })
}

export function useMyBoards(gameId: string, playerId?: string) {
  return useQuery({
    queryKey: queryKeys.myBoards(gameId, playerId ?? ''),
    queryFn: () => api.getMyBoards(gameId, playerId!),
    enabled: !!gameId && !!playerId,
  })
}

export function useBoard(boardId: string) {
  return useQuery({
    queryKey: queryKeys.board(boardId),
    queryFn: () => api.getBoardDetails(boardId),
    enabled: !!boardId,
  })
}

export function useScoreEvents(gameId: string) {
  return useQuery({
    queryKey: queryKeys.scores(gameId),
    queryFn: () => api.getScoreEvents(gameId),
    enabled: !!gameId,
  })
}

export function useTargetClaims(gameId: string) {
  return useQuery({
    queryKey: queryKeys.claims(gameId),
    queryFn: () => api.getTargetClaims(gameId),
    enabled: !!gameId,
  })
}

export function useGuesses(gameId: string) {
  return useQuery({
    queryKey: queryKeys.guesses(gameId),
    queryFn: () => api.getGuesses(gameId),
    enabled: !!gameId,
  })
}

function invalidateCurrentPlayer(qc: ReturnType<typeof useQueryClient>, gameId: string) {
  void qc.invalidateQueries({ queryKey: ['current-player', gameId] })
}

export function useInvalidateGame(gameId: string) {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.game(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.players(gameId) })
    invalidateCurrentPlayer(qc, gameId)
    void qc.invalidateQueries({ queryKey: queryKeys.setupFeed(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.setupProgress(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.scores(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.claims(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.guesses(gameId) })
  }
}

export function useCreateGame() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: api.createGame,
    onSuccess: () => {
      void qc.invalidateQueries()
    },
  })
}

export function useJoinGame() {
  return useMutation({ mutationFn: ({ code, name }: { code: string; name: string }) => api.joinGame(code, name) })
}

export function useSubmitAction(gameId: string) {
  const invalidate = useInvalidateGame(gameId)
  return useMutation({
    mutationFn: ({ targetId, text }: { targetId: string; text: string }) =>
      api.submitAction(gameId, targetId, text),
    onSuccess: invalidate,
  })
}

export function useToggleUpvote(gameId: string) {
  const invalidate = useInvalidateGame(gameId)
  return useMutation({
    mutationFn: ({ submissionId, voted }: { submissionId: string; voted: boolean }) =>
      voted ? api.removeUpvote(submissionId) : api.upvoteSubmission(submissionId),
    onSuccess: invalidate,
  })
}

export function useMarkSquare(gameId: string, boardId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (squareId: string) => api.markSquare(squareId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.board(boardId) })
      void qc.invalidateQueries({ queryKey: queryKeys.scores(gameId) })
      void qc.invalidateQueries({ queryKey: queryKeys.claims(gameId) })
      void qc.invalidateQueries({ queryKey: queryKeys.game(gameId) })
    },
  })
}

export function useMyGuessDeclines(gameId: string) {
  return useQuery({
    queryKey: queryKeys.guessDeclines(gameId),
    queryFn: () => api.getMyGuessDeclines(),
    enabled: !!gameId,
  })
}

function useInvalidateGuesses(gameId: string) {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.guesses(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.guessDeclines(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.scores(gameId) })
    void qc.invalidateQueries({ queryKey: queryKeys.players(gameId) })
    void qc.invalidateQueries({ queryKey: ['board'] })
    invalidateCurrentPlayer(qc, gameId)
  }
}

export function useSubmitGuess(gameId: string) {
  const onSuccess = useInvalidateGuesses(gameId)
  return useMutation({ mutationFn: (text: string) => api.submitGuess(gameId, text), onSuccess })
}

export function useConfirmGuess(gameId: string) {
  const onSuccess = useInvalidateGuesses(gameId)
  return useMutation({
    mutationFn: ({ guessId, squareId }: { guessId: string; squareId: string }) =>
      api.confirmGuess(guessId, squareId),
    onSuccess,
  })
}

export function useDeclineGuess(gameId: string) {
  const onSuccess = useInvalidateGuesses(gameId)
  return useMutation({ mutationFn: (guessId: string) => api.declineGuess(guessId), onSuccess })
}

export function useNameGiveaway(gameId: string) {
  const onSuccess = useInvalidateGuesses(gameId)
  return useMutation({
    mutationFn: ({ guessId, playerId }: { guessId: string; playerId: string | null }) =>
      api.nameGiveaway(guessId, playerId),
    onSuccess,
  })
}

export function useResolveGuessIncorrect(gameId: string) {
  const onSuccess = useInvalidateGuesses(gameId)
  return useMutation({ mutationFn: (guessId: string) => api.resolveGuessIncorrect(guessId), onSuccess })
}

/** Selected actions the current player may see (never their own until reveal). */
export function useSelectedActions(gameId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.selectedActions(gameId),
    queryFn: () => api.getAllSelectedActions(gameId),
    enabled: !!gameId && enabled,
  })
}

export function useAdminAdjustScore(gameId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ playerId, points, note }: { playerId: string; points: number; note?: string }) =>
      api.adminAdjustScore(gameId, playerId, points, note),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.scores(gameId) })
      void qc.invalidateQueries({ queryKey: queryKeys.players(gameId) })
      invalidateCurrentPlayer(qc, gameId)
    },
  })
}

export function useAdminToggleActionLock(gameId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ actionId, lock, reason }: { actionId: string; lock: boolean; reason?: string }) =>
      lock ? api.adminLockAction(actionId, reason) : api.adminUnlockAction(actionId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.selectedActions(gameId) })
      void qc.invalidateQueries({ queryKey: ['my-boards', gameId] })
      void qc.invalidateQueries({ queryKey: ['board'] })
    },
  })
}
