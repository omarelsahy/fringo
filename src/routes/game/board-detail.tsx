import { useState } from 'react'
import { useParams } from '@tanstack/react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageHeader, LoadingScreen, ErrorBanner } from '@/components/layout'
import { FringoGrid } from '@/components/game/fringo-grid'
import {
  useBoard,
  useConfirmGuess,
  useDeclineGuess,
  useGameSettings,
  useGuesses,
  useMarkSquare,
  useMyGuessDeclines,
  usePlayers,
  useTargetClaims,
} from '@/lib/api/hooks'
import { useBoardRealtime } from '@/lib/realtime'
import { Card, CardContent } from '@/components/ui/card'

export function BoardDetailPage() {
  const { gameId, boardId } = useParams({ from: '/game/$gameId/boards/$boardId' })
  const { data: board, isLoading: boardLoading, error: boardError } = useBoard(boardId)
  const { data: settings, isLoading: settingsLoading, error: settingsError } = useGameSettings(gameId)
  const { data: players } = usePlayers(gameId)
  const { data: claims } = useTargetClaims(gameId)
  const { data: guesses } = useGuesses(gameId)
  const { data: declines } = useMyGuessDeclines(gameId)
  const markSquare = useMarkSquare(gameId, boardId)
  const confirmGuess = useConfirmGuess(gameId)
  const declineGuess = useDeclineGuess(gameId)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [picking, setPicking] = useState(false)

  useBoardRealtime(boardId)

  if (boardLoading || settingsLoading) return <LoadingScreen />

  if (boardError || settingsError) {
    return <ErrorBanner message={boardError?.message ?? settingsError?.message ?? 'Failed to load board'} />
  }

  if (!board || !settings) {
    return <ErrorBanner message="Board not found. Try going back and opening it again." />
  }

  const targetName = board.target.display_name
  const disabled = board.state !== 'active'
  const playerMap = Object.fromEntries((players ?? []).map((p) => [p.id, p.display_name]))
  const claim = claims?.find((c) => c.target_player_id === board.target_player_id)
  const claimedBy = claim ? playerMap[claim.claimed_by_player_id] : undefined

  // The target's open guess, if this player still has to answer it.
  const openGuess = disabled
    ? undefined
    : guesses?.find(
        (g) =>
          g.target_player_id === board.target_player_id &&
          g.result === 'pending' &&
          !(declines ?? []).includes(g.id),
      )
  const pickMode = picking && !!openGuess
  const busy = markSquare.isPending || confirmGuess.isPending || declineGuess.isPending

  async function handleMark(squareId: string) {
    setError('')
    setMessage('')
    try {
      const result = await markSquare.mutateAsync(squareId)
      if (result.fringo?.claimed) {
        setMessage(
          `Fringo! +${result.fringo.points} points (${result.fringo.reason === 'multi_fringo' ? 'double Fringo' : 'Fringo'})`,
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mark failed')
    }
  }

  async function handlePick(squareId: string) {
    if (!openGuess) return
    setError('')
    setMessage('')
    try {
      const result = await confirmGuess.mutateAsync({ guessId: openGuess.id, squareId })
      setPicking(false)
      setMessage(
        result === 'correct_pre_action'
          ? `${targetName} guessed it before it happened: they earn a point and the action is locked on every board.`
          : `${targetName} guessed it after someone marked it: it's locked for everyone who hadn't, and ${targetName} will name who gave it away.`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm the guess')
    }
  }

  async function handleDecline() {
    if (!openGuess) return
    setError('')
    setMessage('')
    try {
      await declineGuess.mutateAsync(openGuess.id)
      setPicking(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not answer the guess')
    }
  }

  return (
    <>
      <PageHeader
        title={`${targetName}'s Board`}
        subtitle={pickMode ? 'Tap the square that matches the guess' : 'Tap to mark'}
        action={
          disabled ? <Badge variant="warning">Fringo claimed</Badge> : undefined
        }
      />
      <div className="flex flex-1 flex-col gap-4 p-4">
        {error && <ErrorBanner message={error} />}
        {message && (
          <Card className="border-emerald-500/50 bg-emerald-500/10">
            <CardContent className="p-4 text-center font-semibold text-emerald-300">
              {message}
            </CardContent>
          </Card>
        )}
        {openGuess && (
          <Card className="border-amber-400/50 bg-amber-400/10">
            <CardContent className="space-y-3 p-4 text-sm">
              <p>
                <span className="font-semibold">{targetName}</span> guessed{' '}
                <span className="italic">&ldquo;{openGuess.guess_text}&rdquo;</span>
              </p>
              <p className="text-muted-foreground">
                Close enough counts. If it matches an action on this board, pick that square.
                Otherwise say it isn&apos;t here.
              </p>
              <div className="flex flex-wrap gap-2">
                {pickMode ? (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPicking(false)}>
                    Cancel
                  </Button>
                ) : (
                  <Button size="sm" disabled={busy} onClick={() => setPicking(true)}>
                    Pick the matching square
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={busy} onClick={handleDecline}>
                  It&apos;s not on my board
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
        <FringoGrid
          rows={settings.board_rows}
          cols={settings.board_cols}
          squares={board.squares}
          onMark={handleMark}
          pickMode={pickMode}
          onPick={handlePick}
          locked={disabled}
          claimedBy={claimedBy}
          disabled={disabled || busy}
        />
        <p className="text-center text-xs text-muted-foreground">
          Marks are private. {targetName} makes guesses from the Guess tab; you&apos;ll be asked
          about them here.
        </p>
      </div>
    </>
  )
}
