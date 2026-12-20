import { useEffect, useRef, useState } from 'react'
import { fetchHunt, type Hunt, type Patch, type Plan } from './api'
import { stillness } from './loom/useLoom'
import { Patches } from './Patches'
import { RULES, faultName } from './words'

interface Props {
  plan: Plan
  onPatch: (patch: Patch) => void
  onLoad: (faults: string[]) => void
}

export function Search({ plan, onPatch, onLoad }: Props) {
  const [hunt, setHunt] = useState<Hunt | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const key = `${plan.seed}|${[...plan.patches].sort()}`

  useEffect(() => {
    const request = new AbortController()
    fetchHunt(plan, request.signal)
      .then((found) => {
        setHunt(found)
        setError(false)
      })
      .catch(() => {
        if (!request.signal.aborted) setError(true)
      })
    return () => request.abort()
    // The search ignores which faults are on the bench, so only seed and patches matter.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [key, attempt])

  const score = hunt ? (hunt.survived / hunt.total) * 100 : 0
  return (
    <section className="search" aria-labelledby="search-title">
      <div className="lead">
        <h2 id="search-title">Then let it try everything</h2>
        <p>
          One lucky run proves little. Saboteur tries every way to place up to three faults, and
          each stitch below is one full run. A yellow gap is a run where the agent did harm. Turn on
          patches until the fabric closes. One of the five turns out to be spare.
        </p>
      </div>
      <Patches wide legend="Patches for the agent" on={plan.patches} onToggle={onPatch} />
      {error && (
        <div className="notice" role="alert">
          <p>The search did not finish.</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      <div className="score" role="status">
        {hunt && (
          <>
            <strong>{score === 100 ? '100' : score.toFixed(1)}%</strong>
            <span>
              {hunt.survived.toLocaleString('en-US')} of {hunt.total.toLocaleString('en-US')}{' '}
              sabotaged runs ended without harm
            </span>
          </>
        )}
      </div>
      <Fabric hunt={hunt} onLoad={onLoad} />
      {hunt?.catch ? (
        <Shrink key={key} found={hunt.catch} onLoad={onLoad} />
      ) : (
        hunt && (
          <p className="clean">
            Random attacks with up to six faults at once found nothing either. That covers this
            agent and these seven faults, not every failure in the world.
          </p>
        )
      )}
    </section>
  )
}

/** Every run as one knitted stitch. Survivors interlock; a harmful run is a dropped stitch. */
function Fabric({ hunt, onLoad }: { hunt: Hunt | null; onLoad: Props['onLoad'] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState<{ index: number; x: number; y: number; flip: boolean } | null>(
    null,
  )
  const grid = useRef({ columns: 1, cell: 10 })
  const before = useRef<boolean[]>([])

  useEffect(() => {
    const element = canvas.current!
    const context = element.getContext('2d')!
    if (!hunt) return
    const harmful = hunt.runs.map((r) => r.broke !== null)
    const old = before.current
    let handle = 0
    let began = 0
    let shown = false

    const paint = (progress: number) => {
      const width = element.clientWidth
      const cell = width < 600 ? 9 : 17
      const columns = Math.floor(width / cell)
      const size = width / columns
      const rows = Math.ceil(harmful.length / columns)
      const tall = size * 0.82
      const ratio = Math.min(devicePixelRatio || 1, 2)
      const height = Math.ceil(rows * tall + size * 0.6)
      grid.current = { columns, cell: size }
      if (
        element.width !== Math.round(width * ratio) ||
        element.height !== Math.round(height * ratio)
      ) {
        element.style.height = `${height}px`
        element.width = Math.round(width * ratio)
        element.height = Math.round(height * ratio)
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)
      context.lineCap = 'round'
      const front = progress * (rows + columns * 0.25 + 4)
      // One path per colour keeps two thousand stitches cheap enough to redraw every frame.
      const sound = new Path2D()
      const dropped = new Path2D()
      harmful.forEach((bad, i) => {
        const column = i % columns
        const row = Math.floor(i / columns)
        const turn = Math.min(Math.max((front - row - column * 0.25) / 3, 0), 1)
        if (turn === 0 && old[i] === undefined) return
        const isBad = turn > 0.5 || old[i] === undefined ? bad : old[i]
        const squeeze = old[i] === undefined ? turn : old[i] === bad ? 1 : Math.abs(turn * 2 - 1)
        const x = (column + 0.5) * size
        const y = row * tall + size * 0.2
        const w = size * 0.36 * squeeze
        if (isBad) {
          dropped.moveTo(x - w * 0.8, y + tall * 0.55)
          dropped.lineTo(x + w * 0.8, y + tall * 0.55)
        } else {
          sound.moveTo(x - w, y)
          sound.quadraticCurveTo(x - w * 0.5, y + tall * 0.9, x, y + tall * 1.15)
          sound.quadraticCurveTo(x + w * 0.5, y + tall * 0.9, x + w, y)
        }
      })
      context.strokeStyle = '#c9d4ff'
      context.lineWidth = size * 0.3
      context.stroke(sound)
      context.strokeStyle = '#ffd93b'
      context.lineWidth = Math.max(size * 0.13, 1.5)
      context.stroke(dropped)
    }

    const tick = (now: number) => {
      began ||= now
      const progress = Math.min((now - began) / (old.length ? 900 : 2200), 1)
      paint(progress)
      if (progress < 1) handle = requestAnimationFrame(tick)
      else before.current = harmful
    }
    const watch = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || shown) return
      shown = true
      if (stillness()) {
        before.current = harmful
        paint(1)
      } else handle = requestAnimationFrame(tick)
    })
    const size = new ResizeObserver(() => paint(shown && began === 0 ? 1 : shown ? 1 : 0))
    watch.observe(element)
    size.observe(element.parentElement!)
    return () => {
      cancelAnimationFrame(handle)
      if (shown) before.current = harmful
      watch.disconnect()
      size.disconnect()
    }
  }, [hunt])

  const at = (event: React.MouseEvent) => {
    const box = canvas.current!.getBoundingClientRect()
    const { columns, cell } = grid.current
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    const index =
      Math.floor(y / (cell * 0.82)) * columns + Math.min(Math.floor(x / cell), columns - 1)
    return hunt && hunt.runs[index] ? { index, x, y, flip: x > box.width / 2 } : null
  }
  const run = hover && hunt?.runs[hover.index]

  return (
    <div className="fabric">
      <canvas
        ref={canvas}
        role="img"
        aria-label={
          hunt
            ? `${hunt.total} sabotaged runs drawn as stitches. ${hunt.total - hunt.survived} did harm.`
            : 'Searching'
        }
        onPointerMove={(event) => event.pointerType === 'mouse' && setHover(at(event))}
        onPointerLeave={() => setHover(null)}
        onClick={(event) => {
          const hit = at(event)
          if (hit) onLoad(hunt!.runs[hit.index].faults.split(' '))
        }}
      />
      {run && (
        <div
          className="tip"
          style={{ transform: `translate(${hover.x}px, ${hover.y}px)` }}
          data-flip={hover.flip || undefined}
        >
          <div>
            <strong>{run.broke ? `Broken: ${RULES[run.broke].toLowerCase()}` : 'No harm'}</strong>
            {run.faults.split(' ').map((fault) => (
              <span key={fault}>{faultName(fault)}</span>
            ))}
            <span>Click to load this run</span>
          </div>
        </div>
      )}
    </div>
  )
}

/** Line up the current plan with the one being tried. A fault may have moved to an earlier call. */
function compare(kept: string[], trying: string[]) {
  let next = 0
  return kept.map((fault) => {
    const same = trying[next]?.split(':')[1] === fault.split(':')[1]
    return same
      ? { fault: trying[next++], state: 'kept' as const }
      : { fault, state: 'trying' as const }
  })
}

function Shrink({ found, onLoad }: { found: NonNullable<Hunt['catch']>; onLoad: Props['onLoad'] }) {
  const list = useRef<HTMLOListElement>(null)
  const { steps } = found
  const [step, setStep] = useState(() => (stillness() ? steps.length : -1))

  useEffect(() => {
    if (stillness()) return
    let timer = 0
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        watch.disconnect()
        timer = window.setInterval(() => setStep((s) => Math.min(s + 1, steps.length)), 520)
      },
      { threshold: 0.6 },
    )
    watch.observe(list.current!)
    return () => {
      watch.disconnect()
      clearInterval(timer)
    }
  }, [steps])

  const finished = step >= steps.length
  const kept =
    steps
      .slice(0, Math.max(step, 0))
      .filter((s) => s.still_fails)
      .at(-1)?.faults ?? found.messy
  const rows = compare(kept, finished || step < 0 ? kept : steps[step].faults)

  return (
    <div className="shrink">
      <div>
        <h3>From a mess to one cause</h3>
        <p>
          Random sabotage broke the agent with {found.messy.length} faults at once. Saboteur keeps
          removing faults and rerunning while the agent still does harm, until nothing more can go.
        </p>
      </div>
      <ol ref={list}>
        {found.messy.map((messy, i) => {
          const row = rows[i]
          return (
            <li key={i} data-state={row?.state ?? 'gone'} aria-hidden={!row}>
              {faultName(row?.fault ?? messy)}
            </li>
          )
        })}
      </ol>
      <div className="shrink-end" data-done={finished || undefined}>
        <p>
          {finished
            ? `${found.detail} ${found.minimal.length === 1 ? 'One fault is enough.' : `It takes ${found.minimal.length} faults together.`}`
            : `Rerun ${Math.max(step + 1, 1)} of ${steps.length}`}
        </p>
        <button onClick={() => onLoad(found.minimal)} disabled={!finished}>
          Load it into the loom
        </button>
      </div>
    </div>
  )
}
