import { Check, Lock, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { BoardSquareWithAction } from '@/types/app'

interface FringoGridProps {
  rows: number
  cols: number
  squares: BoardSquareWithAction[]
  onMark?: (squareId: string) => void
  /** Answering a guess: tapping a square picks it instead of marking it */
  pickMode?: boolean
  onPick?: (squareId: string) => void
  disabled?: boolean
  /** Board-level lock (e.g. target claimed) — grey overlay + lock icon */
  locked?: boolean
  /** True when the current player achieved the Fringo on this board */
  wonFringo?: boolean
  /** Display name of the player who claimed this target */
  claimedBy?: string
}

export function FringoGrid({ rows, cols, squares, onMark, pickMode, onPick, disabled, locked, wonFringo, claimedBy }: FringoGridProps) {
  const grid: (BoardSquareWithAction | null)[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => null),
  )

  for (const sq of squares) {
    grid[sq.row_index][sq.col_index] = sq
  }

  return (
    <div className="relative">
      <div
        className={cn('grid gap-2', locked && 'pointer-events-none select-none opacity-50 grayscale')}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        aria-hidden={locked || undefined}
      >
        {grid.flatMap((row, r) =>
          row.map((sq, c) => {
            if (!sq) {
              return <div key={`${r}-${c}`} className="aspect-square rounded-md bg-secondary/30" />
            }

            return (
              <SquareButton
                key={sq.id}
                square={sq}
                disabled={disabled}
                onMark={onMark}
                pickMode={pickMode}
                onPick={onPick}
              />
            )
          }),
        )}
      </div>
      {locked && wonFringo && (
        <div
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg bg-emerald-500/25"
          aria-hidden
        >
          <Check className="h-12 w-12 text-emerald-400" strokeWidth={2.5} />
          <span className="text-base font-semibold text-emerald-300">You got a Fringo!</span>
        </div>
      )}
      {locked && !wonFringo && (
        <div
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg bg-background/60"
          aria-hidden
        >
          <Lock className="h-10 w-10 text-muted-foreground" strokeWidth={2} />
          <span className="text-sm font-medium text-muted-foreground">Fringo claimed</span>
          {claimedBy && (
            <span className="text-sm text-muted-foreground">Claimed by: {claimedBy}</span>
          )}
        </div>
      )}
    </div>
  )
}

function SquareButton({
  square,
  disabled,
  onMark,
  pickMode,
  onPick,
}: {
  square: BoardSquareWithAction
  disabled?: boolean
  onMark?: (squareId: string) => void
  pickMode?: boolean
  onPick?: (squareId: string) => void
}) {
  const isFree = square.state === 'free'
  const isMarked = square.state === 'marked' || square.state === 'winning'
  const isLocked = square.state === 'locked'
  const canPick = !!pickMode && !disabled && !isFree && !isLocked && !!onPick
  const canMark = !pickMode && !disabled && square.state === 'unmarked' && !!onMark
  const canTap = canPick || canMark

  function handleClick() {
    if (canPick) onPick?.(square.id)
    else if (canMark) onMark?.(square.id)
  }

  return (
    <button
      type="button"
      disabled={!canTap}
      onClick={handleClick}
      className={cn(
        'relative aspect-square rounded-md border p-1 text-left text-[10px] leading-tight transition-colors sm:text-xs',
        isFree && 'border-primary/40 bg-primary/10 font-semibold',
        isMarked && 'border-emerald-500/50 bg-emerald-500/20',
        (isLocked || square.state === 'unmarked') && 'border-border bg-card',
        canMark && 'hover:border-primary/50',
        canPick && 'border-amber-400/70 hover:bg-amber-400/10',
        canTap && 'cursor-pointer active:scale-95',
        disabled && 'cursor-not-allowed',
      )}
    >
      {isFree ? 'FREE' : square.selected_actions?.action_text ?? '...'}
      {isLocked && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md bg-red-500/25"
        >
          <X className="size-[88%] text-red-500" strokeWidth={2.5} />
        </span>
      )}
    </button>
  )
}
