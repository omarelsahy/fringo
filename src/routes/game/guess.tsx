import { useState } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader, ErrorBanner } from '@/components/layout'
import {
  useCurrentPlayer,
  useDeclineGuess,
  useGuesses,
  useMyBoards,
  useMyGuessDeclines,
  useNameGiveaway,
  usePlayers,
  useResolveGuessIncorrect,
  useSubmitGuess,
  useTargetClaims,
} from '@/lib/api/hooks'
import { gameSearch } from '@/lib/route-search'

const resultLabels: Record<string, string> = {
  pending: 'Waiting for answers',
  correct_pre_action: 'Correct, before it happened',
  correct_post_action: 'Correct, after it happened',
  incorrect: 'Incorrect',
  void: 'Void',
}

export function GuessPage() {
  const { gameId } = useParams({ from: '/game/$gameId' })
  const { data: currentPlayer } = useCurrentPlayer(gameId)
  const { data: guesses } = useGuesses(gameId)
  const { data: players } = usePlayers(gameId)
  const { data: claims } = useTargetClaims(gameId)
  const { data: declines } = useMyGuessDeclines(gameId)
  const { data: myBoards } = useMyBoards(gameId, currentPlayer?.id)
  const submitGuess = useSubmitGuess(gameId)
  const declineGuess = useDeclineGuess(gameId)
  const nameGiveaway = useNameGiveaway(gameId)
  const resolveIncorrect = useResolveGuessIncorrect(gameId)
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  const me = currentPlayer?.id
  const isHost = currentPlayer?.role === 'host' || currentPlayer?.role === 'admin'
  const playerMap = Object.fromEntries((players ?? []).map((p) => [p.id, p.display_name]))
  const claimedTargets = new Set((claims ?? []).map((c) => c.target_player_id))
  const remaining = currentPlayer?.guesses_remaining ?? 0
  const all = guesses ?? []

  const myOpenGuess = all.find((g) => g.target_player_id === me && g.result === 'pending')
  const giveawayToName = all.find(
    (g) => g.target_player_id === me && g.result === 'correct_post_action' && !g.giveaway_decided_at,
  )
  const toAnswer = all.filter(
    (g) =>
      g.result === 'pending' &&
      g.target_player_id !== me &&
      !claimedTargets.has(g.target_player_id) &&
      !(declines ?? []).includes(g.id),
  )
  const otherPlayers = (players ?? []).filter((p) => p.id !== me)

  async function run(action: () => Promise<unknown>) {
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    }
  }

  function yourGuessesBody() {
    if (me && claimedTargets.has(me)) {
      return <p className="text-sm text-muted-foreground">You&apos;ve been claimed, so your guesses are over.</p>
    }
    if (giveawayToName) {
      return (
        <div className="space-y-3 text-sm">
          <p>
            You guessed <span className="italic">&ldquo;{giveawayToName.guess_text}&rdquo;</span>, but
            someone had already marked it. Who gave it away? They lose a point.
          </p>
          <div className="flex flex-wrap gap-2">
            {otherPlayers.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant="secondary"
                disabled={nameGiveaway.isPending}
                onClick={() => run(() => nameGiveaway.mutateAsync({ guessId: giveawayToName.id, playerId: p.id }))}
              >
                {p.display_name}
              </Button>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={nameGiveaway.isPending}
              onClick={() => run(() => nameGiveaway.mutateAsync({ guessId: giveawayToName.id, playerId: null }))}
            >
              Nobody
            </Button>
          </div>
        </div>
      )
    }
    if (myOpenGuess) {
      return (
        <p className="text-sm text-muted-foreground">
          Waiting for the others to check <span className="italic">&ldquo;{myOpenGuess.guess_text}&rdquo;</span>{' '}
          against their boards.
        </p>
      )
    }
    if (remaining <= 0) {
      return <p className="text-sm text-muted-foreground">You have no guesses left.</p>
    }
    return (
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          const value = text.trim()
          if (!value) return
          void run(async () => {
            await submitGuess.mutateAsync(value)
            setText('')
          })
        }}
      >
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What do you think is on your board?"
          maxLength={200}
        />
        <Button type="submit" className="w-full" disabled={!text.trim() || submitGuess.isPending}>
          Guess ({remaining} left)
        </Button>
      </form>
    )
  }

  return (
    <>
      <PageHeader title="Guesses" subtitle={`You have ${remaining} guess${remaining === 1 ? '' : 'es'} remaining`} />
      <div className="flex flex-1 flex-col gap-4 p-4">
        {error && <ErrorBanner message={error} />}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Guess what&apos;s on your board</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Guess an action the others are trying to get you to do. If nobody has marked it
              yet, you get a point and it&apos;s locked on every board. If someone already has,
              it&apos;s locked for everyone else and you name who gave it away.
            </p>
            {yourGuessesBody()}
          </CardContent>
        </Card>

        {toAnswer.length > 0 && (
          <Card className="border-amber-400/50">
            <CardHeader>
              <CardTitle className="text-base">Guesses to answer</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {toAnswer.map((g) => {
                const board = myBoards?.find((b) => b.target_player_id === g.target_player_id)
                return (
                  <div key={g.id} className="space-y-2 rounded-md border border-border p-3 text-sm">
                    <p>
                      <span className="font-medium">{playerMap[g.target_player_id]}</span> guessed{' '}
                      <span className="italic">&ldquo;{g.guess_text}&rdquo;</span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {board && (
                        <Button size="sm" asChild>
                          <Link
                            to="/game/$gameId/boards/$boardId"
                            params={{ gameId, boardId: board.id }}
                            search={gameSearch()}
                          >
                            Find it on my board
                          </Link>
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={declineGuess.isPending}
                        onClick={() => run(() => declineGuess.mutateAsync(g.id))}
                      >
                        It&apos;s not on my board
                      </Button>
                    </div>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Guess History</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {all.length === 0 && (
              <p className="text-sm text-muted-foreground">No guesses yet.</p>
            )}
            {all.map((g) => (
              <div key={g.id} className="space-y-1 rounded-md border border-border p-3 text-sm">
                <p>
                  <span className="font-medium">{playerMap[g.target_player_id]}</span>
                  {g.guess_text ? (
                    <>
                      {' guessed '}
                      <span className="italic">&ldquo;{g.guess_text}&rdquo;</span>
                    </>
                  ) : (
                    ' made a wrong guess'
                  )}
                </p>
                {g.result === 'correct_post_action' && g.giveaway_decided_at && (
                  <p className="text-muted-foreground">
                    {g.accused_giveaway_player_id
                      ? `Given away by ${playerMap[g.accused_giveaway_player_id] ?? 'someone'}`
                      : 'Nobody named as the giveaway'}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{resultLabels[g.result] ?? g.result}</Badge>
                  {isHost && g.result === 'pending' && g.target_player_id !== me && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={resolveIncorrect.isPending}
                      onClick={() => run(() => resolveIncorrect.mutateAsync(g.id))}
                    >
                      Host: mark incorrect
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  )
}
