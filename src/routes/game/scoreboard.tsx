import { useParams } from '@tanstack/react-router'
import { PageHeader, LoadingScreen } from '@/components/layout'
import { Scoreboard } from '@/components/game/scoreboard'
import { HostCorrections } from '@/components/game/host-corrections'
import { useCurrentPlayer, useGame, usePlayers, useScoreEvents, useTargetClaims } from '@/lib/api/hooks'

export function ScoreboardPage() {
  const { gameId } = useParams({ from: '/game/$gameId' })
  const { data: players, isLoading: loadingPlayers } = usePlayers(gameId)
  const { data: events, isLoading: loadingEvents } = useScoreEvents(gameId)
  const { data: claims, isLoading: loadingClaims } = useTargetClaims(gameId)
  const { data: game } = useGame(gameId)
  const { data: currentPlayer } = useCurrentPlayer(gameId)
  const isHost = currentPlayer?.role === 'host' || currentPlayer?.role === 'admin'

  if (loadingPlayers || loadingEvents || loadingClaims) return <LoadingScreen />

  const playerMap = Object.fromEntries((players ?? []).map((p) => [p.id, p.display_name]))

  return (
    <>
      <PageHeader title="Scoreboard" subtitle="Live standings and events" />
      <div className="space-y-4 p-4">
        <Scoreboard
          players={players ?? []}
          claims={claims ?? []}
          events={events ?? []}
          playerNameById={playerMap}
        />
        {isHost && game && currentPlayer && (
          <HostCorrections
            gameId={gameId}
            status={game.status}
            players={players ?? []}
            currentPlayerId={currentPlayer.id}
          />
        )}
      </div>
    </>
  )
}
