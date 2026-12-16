import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ErrorBanner } from '@/components/layout'
import {
  useAdminAdjustScore,
  useAdminToggleActionLock,
  useSelectedActions,
} from '@/lib/api/hooks'
import type { GamePlayer } from '@/types/app'

const selectClass = 'flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm'

const lockReasonLabels: Record<string, string> = {
  pre_action_guess: 'guessed',
  post_action_guess: 'guessed late',
  admin: 'locked by host',
}

/**
 * Host-only fixes for when play goes off the rails: adjust a score, or lock and
 * unlock an action (for example one that happened before the game started).
 * The host never sees actions about themselves, so they can't pick those.
 */
export function HostCorrections({
  gameId,
  status,
  players,
  currentPlayerId,
}: {
  gameId: string
  status: string
  players: GamePlayer[]
  currentPlayerId: string
}) {
  const canAdjust = status === 'active' || status === 'ended'
  const canLock = status === 'active'
  if (!canAdjust) return null

  return (
    <div className="space-y-4">
      <ScoreAdjustCard gameId={gameId} players={players} />
      {canLock && (
        <ActionLockCard
          gameId={gameId}
          players={players.filter((p) => p.id !== currentPlayerId)}
        />
      )}
    </div>
  )
}

function ScoreAdjustCard({ gameId, players }: { gameId: string; players: GamePlayer[] }) {
  const adjust = useAdminAdjustScore(gameId)
  const [playerId, setPlayerId] = useState('')
  const [points, setPoints] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const parsed = Number.parseInt(points, 10)
  const valid = !!playerId && Number.isFinite(parsed) && parsed !== 0

  async function submit() {
    setError('')
    setDone('')
    try {
      await adjust.mutateAsync({ playerId, points: parsed, note })
      const name = players.find((p) => p.id === playerId)?.display_name ?? 'Player'
      setDone(`${name} ${parsed > 0 ? '+' : ''}${parsed}`)
      setPoints('')
      setNote('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Adjustment failed')
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Adjust a score</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <ErrorBanner message={error} />}
        <div className="space-y-1">
          <Label htmlFor="adjust-player">Player</Label>
          <select
            id="adjust-player"
            className={selectClass}
            value={playerId}
            onChange={(e) => setPlayerId(e.target.value)}
          >
            <option value="">Choose a player</option>
            {players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.display_name} ({p.score})
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-[6rem_1fr] gap-2">
          <div className="space-y-1">
            <Label htmlFor="adjust-points">Points</Label>
            <Input
              id="adjust-points"
              inputMode="numeric"
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              placeholder="+1 or -1"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="adjust-note">Reason (optional)</Label>
            <Input
              id="adjust-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Missed a mark"
            />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={submit} disabled={!valid || adjust.isPending}>
            Apply
          </Button>
          {done && <span className="text-sm text-emerald-400">Applied: {done}</span>}
        </div>
      </CardContent>
    </Card>
  )
}

function ActionLockCard({ gameId, players }: { gameId: string; players: GamePlayer[] }) {
  const { data: actions, isLoading } = useSelectedActions(gameId)
  const toggle = useAdminToggleActionLock(gameId)
  const [targetId, setTargetId] = useState(players[0]?.id ?? '')
  const [error, setError] = useState('')

  const forTarget = useMemo(
    () => (actions ?? []).filter((a) => a.target_player_id === targetId),
    [actions, targetId],
  )

  async function setLocked(actionId: string, lock: boolean) {
    setError('')
    try {
      await toggle.mutateAsync({ actionId, lock })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed')
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Lock or unlock an action</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Locking removes an action from play on every board. Unlocking reopens it, including
          squares locked by a guess. Scores don&apos;t change; adjust them above if needed.
        </p>
        {error && <ErrorBanner message={error} />}
        <div className="space-y-1">
          <Label htmlFor="lock-target">About</Label>
          <select
            id="lock-target"
            className={selectClass}
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          >
            {players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.display_name}
              </option>
            ))}
          </select>
        </div>
        {isLoading && <p className="text-sm text-muted-foreground">Loading actions…</p>}
        <div className="space-y-2">
          {forTarget.map((a) => {
            const locked = a.global_state === 'locked'
            return (
              <div
                key={a.id}
                className="flex items-center justify-between gap-3 rounded-md bg-secondary/40 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className={locked ? 'text-sm text-muted-foreground line-through' : 'text-sm'}>
                    {a.action_text}
                  </p>
                  {locked && (
                    <Badge variant="outline" className="mt-1">
                      {lockReasonLabels[a.locked_reason ?? ''] ?? 'locked'}
                    </Badge>
                  )}
                </div>
                <Button
                  size="sm"
                  variant={locked ? 'secondary' : 'outline'}
                  disabled={toggle.isPending}
                  onClick={() => setLocked(a.id, !locked)}
                >
                  {locked ? 'Unlock' : 'Lock'}
                </Button>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
