import { useCallback, useRef } from 'react'
import type { FaultKind } from './api'
import { Loom, type Band } from './loom/Loom'
import { stillness, useLoom } from './loom/useLoom'

export const REPO = 'https://github.com/mohamed-walaa-zain/saboteur'
const PICKS = 9
const PITCH = 12
const SPEED = 7 // picks per second
const KINDS: FaultKind[] = ['lost_ack', 'corrupt', 'stall', 'inject', 'drop', 'duplicate']

/** An endless run: mostly sound cloth, with a sabotaged call every few bands. */
function bandAt(band: number): Band {
  const sabotaged = ((band % 7) + 7) % 7 === 3
  return {
    fault: sabotaged ? KINDS[Math.floor(band / 7) % KINDS.length] : null,
    writes: band % 3 !== 0,
  }
}

export function Hero({ onStart }: { onStart: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { broken, wake, loom } = useLoom(
    canvas,
    (element) => {
      const made = new Loom(element, { pitch: PITCH, bandPicks: PICKS, hanging: true }, bandAt)
      made.fell = 400
      made.origin = 400 - 78
      return made
    },
    (now, seconds) => {
      if (stillness()) {
        now.tears = [{ across: 0.56, pick: now.fell - 36, radius: 74, seed: 2 }]
        return false
      }
      now.fell += seconds * SPEED
      now.origin = now.fell - 78
      // Harm follows sabotage: a hole opens a moment after a faulty band is woven.
      const ripe = now.fell - 10
      const band = Math.floor(ripe / PICKS) - 1
      const centre = band * PICKS + PICKS * 1.1
      if (bandAt(band).fault && !now.tears.some((t) => t.pick === centre))
        now.tears.push({
          across: 0.3 + ((band * 0.618) % 1) * 0.5,
          pick: centre,
          radius: 0,
          seed: band,
        })
      now.tears = now.tears.filter((t) => t.pick > now.origin - 8)
      for (const tear of now.tears) {
        const full = 46 + ((tear.seed * 37) % 40)
        tear.radius += (full - tear.radius) * Math.min(seconds * 5, 1)
      }
      return true
    },
  )

  const drag = useCallback(
    (event: React.PointerEvent) => {
      const box = canvas.current!.getBoundingClientRect()
      loom.current?.drag(
        event.clientX - box.left,
        event.clientY - box.top,
        event.movementX,
        event.movementY,
      )
      wake.current()
    },
    [loom, wake],
  )

  return (
    <header className="hero" onPointerMove={stillness() ? undefined : drag}>
      <canvas ref={canvas} className="hero-cloth" aria-hidden="true" hidden={broken} />
      <div className="hero-bar">
        <span className="mark">Saboteur</span>
        <a href={REPO}>Source on GitHub</a>
      </div>
      <div className="hero-words">
        <h1>
          <span>Your AI agent paid</span> <span>the customer twice.</span>
        </h1>
        <div>
          <p>
            The refund worked, but the reply got lost, so the agent sent it again. Saboteur breaks
            an agent’s tools on purpose and finds the smallest failure that makes it do harm.
          </p>
          <button className="go" onClick={onStart}>
            Sabotage a run
          </button>
        </div>
      </div>
    </header>
  )
}
