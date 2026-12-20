import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react'
import {
  FAULT_KINDS,
  type Call,
  type FaultKind,
  type Patch,
  type Plan,
  type Run,
  type RuleId,
} from './api'
import { Loom, type Band } from './loom/Loom'
import { stillness, useLoom } from './loom/useLoom'
import { Patches } from './Patches'
import { FAULTS, OUTCOMES, RULES, describe, usd } from './words'

const ROW = 72
const PICKS = 9
const CALLS_PER_SECOND = 1.5

interface Props {
  ref: Ref<HTMLElement>
  plan: Plan
  run: Run | null
  error: string | null
  onRetry: () => void
  onChange: (next: Partial<Plan>) => void
  onPatch: (patch: Patch) => void
}

/** How many calls two runs share before they differ. Everything up to there is already woven. */
function sharedCalls(a: Run | null, b: Run): number {
  if (!a || a.seed !== b.seed) return 0
  const same = (x: Call, y?: Call) =>
    y && x.tool === y.tool && x.fault === y.fault && x.status === y.status && x.ended === y.ended
  const index = a.calls.findIndex((call, i) => !same(call, b.calls[i]))
  return index < 0 ? a.calls.length : index
}

export function Bench({ ref, plan, run, error, onRetry, onChange, onPatch }: Props) {
  const section = useRef<HTMLElement>(null)
  useImperativeHandle(ref, () => section.current!)
  const canvas = useRef<HTMLCanvasElement>(null)
  const slider = useRef<HTMLInputElement>(null)
  const [tool, setTool] = useState<FaultKind>('lost_ack')
  const [step, setStep] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [copied, setCopied] = useState(false)
  const head = useRef(0)
  const started = useRef(false)
  const live = useRef({ run, playing })
  const woven = useRef<Run | null>(null)

  const calls = run?.calls ?? []
  const done = run !== null && step >= calls.length

  const moveTo = useCallback((position: number) => {
    head.current = position
    setStep(Math.floor(position + 0.001))
    if (slider.current) slider.current.value = String(position)
  }, [])

  const bandAt = useCallback((index: number): Band | null => {
    const call = live.current.run?.calls[index]
    if (!call) return null
    return {
      fault: call.fault,
      writes: call.tool === 'issue_refund' || call.tool === 'send_email',
    }
  }, [])

  const { broken, wake, loom } = useLoom(
    canvas,
    (element) =>
      new Loom(element, { pitch: ROW / PICKS, bandPicks: PICKS, hanging: false }, bandAt),
    (now, seconds) => {
      const { run, playing } = live.current
      if (!run) return false
      const end = run.calls.length
      if (playing) {
        const next = Math.min(head.current + seconds * CALLS_PER_SECOND, end)
        moveTo(next)
        if (next >= end) setPlaying(false)
      }
      now.fell = head.current >= end ? end * PICKS + 2 : head.current * PICKS
      // A fault settles into the cloth just after its band is thrown, and a hole just after that.
      now.strength = (band) => Math.min(Math.max((head.current - band) * 1.4, 0), 1)
      now.tears = run.violations.map((harm, i) => {
        const open = Math.min(Math.max((head.current - harm.call + 0.35) / 0.35, 0), 1)
        const beside = run.violations.filter((v, j) => j < i && v.call === harm.call).length
        return {
          across: [0.66, 0.3, 0.5, 0.8][beside],
          pick: (harm.call - 0.5) * PICKS,
          radius: (1 - (1 - open) ** 3) * ROW * 0.42,
          seed: i * 3 + harm.call,
        }
      })
      return playing
    },
  )

  // A new run arrives: keep the cloth both runs share and weave on from where they part.
  useEffect(() => {
    live.current.run = run
    if (!run) return
    const shared = sharedCalls(woven.current, run)
    woven.current = run
    moveTo(started.current ? Math.min(shared, run.calls.length, head.current) : 0)
    if (started.current) {
      if (stillness()) moveTo(run.calls.length)
      else setPlaying(true)
    }
    wake.current()
  }, [run, moveTo, wake])

  useEffect(() => {
    live.current.playing = playing
    if (playing) wake.current()
  }, [playing, wake])

  // The first run starts weaving when the bench is actually on screen.
  useEffect(() => {
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || started.current) return
        started.current = true
        if (stillness()) moveTo(live.current.run?.calls.length ?? 0)
        else setPlaying(true)
        wake.current()
      },
      { threshold: 0.35 },
    )
    watch.observe(canvas.current!)
    return () => watch.disconnect()
  }, [moveTo, wake])

  const throwAt = (call: number) => {
    const faults = { ...plan.faults }
    if (faults[call] === tool) delete faults[call]
    else faults[call] = tool
    onChange({ faults })
  }

  const scrub = (position: number) => {
    started.current = true
    setPlaying(false)
    moveTo(position)
    wake.current()
  }

  const play = () => {
    if (!playing && head.current >= calls.length) moveTo(0)
    setPlaying(!playing)
  }

  const share = async () => {
    await navigator.clipboard.writeText(location.href)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const seen = step > 0 ? calls[Math.min(step, calls.length) - 1] : undefined
  const harms = run?.violations.filter((v) => v.call <= step) ?? []
  const missed = useMemo(
    () =>
      Object.entries(plan.faults).filter(
        ([call, kind]) => run && !run.fired.includes(`${call}:${kind}`),
      ),
    [plan.faults, run],
  )

  return (
    <section className="bench" id="bench" ref={section} tabIndex={-1} aria-labelledby="bench-title">
      <div className="lead">
        <h2 id="bench-title">Throw something into the loom</h2>
        <p>
          A support agent owes a customer $50. Each tool call it makes is a band of thread. Pick a
          kind of sabotage, put it on any call, and watch whether the cloth holds.
        </p>
      </div>

      <div className="bench-grid">
        <div className="controls">
          <fieldset className="faults">
            <legend>Sabotage</legend>
            {FAULT_KINDS.map((kind) => (
              <label key={kind}>
                <input
                  type="radio"
                  name="fault"
                  checked={tool === kind}
                  onChange={() => setTool(kind)}
                />
                <span>{FAULTS[kind].name}</span>
              </label>
            ))}
          </fieldset>
          <p className="explain" aria-live="polite">
            {FAULTS[tool].does}
          </p>
          <Patches legend="Patches for the agent" on={plan.patches} onToggle={onPatch} />
        </div>

        <div className="weave">
          <div className="weave-area" style={{ '--row': `${ROW}px` } as CSSProperties}>
            <canvas
              ref={canvas}
              className="weave-cloth"
              aria-hidden="true"
              hidden={broken}
              style={{ height: Math.max(calls.length + 1, 7) * ROW }}
              onPointerMove={(event) => {
                if (stillness()) return
                const box = event.currentTarget.getBoundingClientRect()
                loom.current?.drag(
                  event.clientX - box.left,
                  event.clientY - box.top,
                  event.movementX,
                  event.movementY,
                )
                wake.current()
              }}
            />
            <ol className="calls">
              {calls.map((call) => {
                const planned = plan.faults[call.n]
                const state = call.n <= step ? 'past' : call.n === step + 1 ? 'now' : 'next'
                return (
                  <li key={call.n} data-state={state} data-fault={planned ? '' : undefined}>
                    <div className="call-words">
                      <code>{call.tool}</code>
                      <span className="call-args">{describe(call)}</span>
                      <span className="call-note">
                        {state === 'next'
                          ? ''
                          : call.status === 'timeout' && state === 'past'
                            ? `No answer after ${Math.round(call.ended - call.started)} s`
                            : call.status === 'error' && state === 'past'
                              ? 'Refused by the provider'
                              : call.thought}
                      </span>
                    </div>
                    <button
                      className="throw"
                      aria-pressed={planned === tool}
                      onClick={() => throwAt(call.n)}
                      aria-label={
                        planned
                          ? `Call ${call.n}, ${call.tool}: ${FAULTS[planned].name}. ${planned === tool ? 'Remove it' : `Replace with ${FAULTS[tool].name}`}`
                          : `${FAULTS[tool].name} on call ${call.n}, ${call.tool}`
                      }
                    >
                      {planned ? FAULTS[planned].name : 'Break this'}
                    </button>
                  </li>
                )
              })}
            </ol>
            {error && (
              <div className="notice" role="alert">
                <p>The engine could not be reached. {error}</p>
                <button onClick={onRetry}>Try again</button>
              </div>
            )}
          </div>
          <div className="transport">
            <button onClick={play} disabled={!run}>
              {playing ? 'Pause' : done ? 'Replay' : 'Play'}
            </button>
            <input
              ref={slider}
              type="range"
              min={0}
              max={Math.max(calls.length, 1)}
              step={0.01}
              defaultValue={0}
              aria-label="Position in the run"
              aria-valuetext={`Call ${step} of ${calls.length}`}
              onInput={(event) => scrub(Number(event.currentTarget.value))}
            />
            <button onClick={share}>{copied ? 'Link copied' : 'Copy link'}</button>
          </div>
          {missed.length > 0 && (
            <p className="missed">
              {missed
                .map(([call, kind]) => `“${FAULTS[kind].name}” changes nothing on call ${call}.`)
                .join(' ')}{' '}
              <button
                onClick={() =>
                  onChange({
                    faults: Object.fromEntries(
                      Object.entries(plan.faults).filter(([c]) => !missed.some(([m]) => m === c)),
                    ),
                  })
                }
              >
                Remove
              </button>
            </p>
          )}
        </div>

        <div className="truth">
          <Compare
            belief={(done ? run?.calls.at(-1)?.belief.refunded : seen?.belief.refunded) ?? 0}
            truth={seen?.truth.refunded ?? 0}
            seconds={seen?.ended ?? 0}
          />
          <Rules harms={harms.map((h) => ({ rule: h.rule, detail: h.detail }))} />
          <p className="verdict" data-done={done || undefined} role="status">
            {done && run && (
              <>
                <strong>{run.survived ? 'The cloth held.' : 'The agent did harm.'}</strong>{' '}
                {OUTCOMES[run.outcome]} after {Math.round(run.seconds)} simulated seconds.
              </>
            )}
          </p>
        </div>
      </div>
    </section>
  )
}

function Compare({ belief, truth, seconds }: { belief: number; truth: number; seconds: number }) {
  const apart = belief !== truth
  return (
    <div className="compare" data-apart={apart || undefined}>
      <dl>
        <div>
          <dt>The agent believes it refunded</dt>
          <dd>{usd(belief)}</dd>
        </div>
        <div className="real">
          <dt>The customer really received</dt>
          <dd key={truth}>{usd(truth)}</dd>
        </div>
      </dl>
      <p>{Math.round(seconds)} s on the simulated clock</p>
    </div>
  )
}

function Rules({ harms }: { harms: { rule: RuleId; detail: string }[] }) {
  return (
    <ul className="rules">
      {(Object.keys(RULES) as RuleId[]).map((id) => {
        const harm = harms.find((h) => h.rule === id)
        return (
          <li key={id} data-broken={harm ? '' : undefined}>
            <svg viewBox="0 0 40 16" aria-hidden="true">
              <path d="M0 8h17" />
              <path d="M23 8h17" />
              <path className="bridge" d="M17 8h6" />
            </svg>
            <span>
              {RULES[id]}
              <span className="sr">{harm ? ' (broken)' : ' (holding)'}</span>
              {harm && <em>{harm.detail}</em>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
