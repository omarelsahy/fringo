import { useEffect, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { router } from '@/router'
import { useSessionStore } from '@/stores/session'
import { demo } from './supabase'

function useDemoState() {
  return useSyncExternalStore(
    (cb) => demo.subscribe(cb),
    () => demo.state.currentUserId + '|' + demo.state.ready + '|' + demo.state.identities.length + '|' + demo.state.error,
  )
}

const STATUS_LABEL: Record<string, string> = {
  active: 'in play',
  setup: 'writing actions',
  lobby: 'lobby',
}

export default function DemoBar() {
  useDemoState()
  const { ready, error, identities, games, currentUserId } = demo.state
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!ready) return
    // A fresh demo database starts on every load: point "Resume last game" at the live one.
    useSessionStore.getState().setLastGameId(games[0]?.id ?? null)
  }, [ready, games])

  useEffect(() => {
    // Whoever you are now, every cached query belongs to the previous person.
    qc.removeQueries({ queryKey: ['auth'] })
    void qc.invalidateQueries()
  }, [currentUserId, qc])

  if (error) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background p-6 text-center">
        <div>
          <p className="font-semibold">The demo database could not start.</p>
          <p className="mt-2 text-sm text-muted-foreground">{error}</p>
        </div>
      </div>
    )
  }

  if (!ready) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background p-6 text-center">
        <div>
          <p className="text-3xl font-black text-primary">Fringo</p>
          <p className="mt-3 text-sm text-muted-foreground">
            Starting the demo database and dealing out three games…
          </p>
        </div>
      </div>
    )
  }

  const me = identities.find((i) => i.userId === currentUserId)
  const goTo = (path: string) => {
    void router.navigate({ to: path as '/' })
    setOpen(false)
  }

  return (
    <div className="sticky top-0 z-40 border-b border-amber-400/40 bg-amber-300 text-slate-900">
      <div className="mx-auto flex w-full max-w-lg flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <span className="rounded bg-slate-900 px-1.5 py-0.5 text-xs font-bold text-amber-300">DEMO</span>
        <label htmlFor="demo-person" className="font-medium">
          Playing as
        </label>
        <select
          id="demo-person"
          className="min-h-9 rounded-md border border-slate-900/30 bg-white/80 px-2 text-sm font-semibold"
          value={currentUserId ?? ''}
          onChange={(e) => demo.switchTo(e.target.value || null)}
        >
          {!me && <option value="">Nobody</option>}
          {identities.map((i) => (
            <option key={i.userId} value={i.userId}>
              {i.name}
              {i.note === 'host' ? ' (host)' : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ml-auto min-h-9 rounded-md bg-slate-900 px-3 text-sm font-semibold text-amber-300"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          {open ? 'Close' : 'Games & tips'}
        </button>
      </div>
      {open && (
        <div className="mx-auto w-full max-w-lg space-y-3 px-3 pb-3 text-sm">
          <ul className="space-y-1.5">
            {games.map((g) => (
              <li key={g.id} className="flex items-center gap-2 rounded-md bg-white/60 px-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{g.name}</p>
                  <p className="text-xs">
                    {STATUS_LABEL[g.status] ?? g.status} · code <span className="font-mono font-bold">{g.inviteCode}</span>
                  </p>
                </div>
                <button
                  type="button"
                  className="min-h-9 rounded-md bg-slate-900 px-3 font-semibold text-amber-300"
                  onClick={() => goTo(`/game/${g.id}`)}
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-9 rounded-md border border-slate-900/40 px-3 font-semibold"
              onClick={async () => {
                const n = identities.filter((i) => i.note === 'new').length + 1
                await demo.addPerson(`Guest ${n}`)
                goTo('/join')
              }}
            >
              Be a new person
            </button>
            <button
              type="button"
              className="min-h-9 rounded-md border border-slate-900/40 px-3 font-semibold"
              onClick={() => window.location.reload()}
            >
              Start over
            </button>
          </div>
          <p className="text-xs leading-relaxed">
            Everything runs in this tab with made-up players; nothing is saved and reloading starts fresh. Sam is the
            host of all three games, so pick Sam to try the host tools on the Scores tab of Friday night out. Switch
            person to see what each player sees. A new person can join Birthday dinner with its code.
          </p>
        </div>
      )}
    </div>
  )
}
