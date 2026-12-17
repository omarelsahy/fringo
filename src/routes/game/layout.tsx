import { Outlet, useParams, useRouterState } from '@tanstack/react-router'
import { LoadingScreen, ErrorBanner } from '@/components/layout'
import { GameNav } from '@/router'
import { useGame, useCurrentPlayer, useGuesses, useMyGuessDeclines, useTargetClaims } from '@/lib/api/hooks'
import { useGameRealtime } from '@/lib/realtime'
import { ensureAnonymousAuth } from '@/lib/supabase'
import { preserveDevSlotUrl } from '@/dev/slot'
import { useEffect, useRef, useState } from 'react'

export function GameLayout() {
  const { gameId } = useParams({ from: '/game/$gameId' })
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [authError, setAuthError] = useState('')
  const { data: game, isLoading, error } = useGame(gameId)
  const { data: currentPlayer } = useCurrentPlayer(gameId)
  const lastRedirectStatus = useRef<string | null>(null)
  const { data: guesses } = useGuesses(gameId)
  const { data: declines } = useMyGuessDeclines(gameId)
  const { data: claims } = useTargetClaims(gameId)

  useGameRealtime(gameId, currentPlayer?.id)

  useEffect(() => {
    ensureAnonymousAuth().catch((e) => {
      setAuthError(e instanceof Error ? e.message : 'Auth failed')
    })
  }, [])

  useEffect(() => {
    if (!game) return
    if (!pathname.endsWith('/setup')) return
    if (game.status === 'setup') return
    if (lastRedirectStatus.current === game.status) return
    lastRedirectStatus.current = game.status

    if (game.status === 'active' || game.status === 'ended') {
      window.location.assign(preserveDevSlotUrl(`/game/${gameId}/boards`))
    } else if (game.status === 'revealed') {
      window.location.assign(preserveDevSlotUrl(`/game/${gameId}/reveal`))
    } else if (game.status === 'lobby') {
      window.location.assign(preserveDevSlotUrl(`/game/${gameId}`))
    }
  }, [game, gameId, pathname])

  // Guesses waiting on this player: other targets' open guesses to answer,
  // plus their own correct guess whose giveaway they still have to name.
  const me = currentPlayer?.id
  const claimed = new Set((claims ?? []).map((c) => c.target_player_id))
  const guessAlerts = (guesses ?? []).filter(
    (g) =>
      (g.result === 'pending' &&
        g.target_player_id !== me &&
        !claimed.has(g.target_player_id) &&
        !(declines ?? []).includes(g.id)) ||
      (g.target_player_id === me && g.result === 'correct_post_action' && !g.giveaway_decided_at),
  ).length

  if (authError) return <ErrorBanner message={authError} />
  if (isLoading) return <LoadingScreen />
  if (error || !game) return <ErrorBanner message={error?.message ?? 'Game not found'} />

  return (
    <div className="flex flex-1 flex-col">
      <GameNav gameId={gameId} status={game.status} guessAlerts={game.status === 'active' ? guessAlerts : 0} />
      <Outlet />
    </div>
  )
}
