import { useEffect, useRef, useState, type RefObject } from 'react'
import { Loom } from './Loom'

export const stillness = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Ties a Loom to a canvas. `frame` runs only while the canvas is on screen and the tab is visible;
 * it returns true to keep going, and `wake` starts it again.
 */
export function useLoom(
  canvas: RefObject<HTMLCanvasElement | null>,
  create: (canvas: HTMLCanvasElement) => Loom,
  frame: (loom: Loom, seconds: number, time: number) => boolean,
) {
  const [broken, setBroken] = useState(false)
  const wake = useRef(() => {})
  const loomRef = useRef<Loom | null>(null)
  const frameRef = useRef(frame)
  useEffect(() => {
    frameRef.current = frame
  })
  const createRef = useRef(create)

  useEffect(() => {
    const element = canvas.current!
    let loom: Loom | null = null
    let handle = 0
    let previous = 0
    let visible = false
    let slow = 0

    const tick = (now: number) => {
      handle = 0
      if (!loom || !visible) return
      const seconds = previous ? Math.min((now - previous) / 1000, 0.5) : 0
      // Slow graphics chip: draw fewer pixels. Gaps over 0.2 s mean a throttled tab, not a slow chip.
      slow = seconds > 0.028 && seconds < 0.2 ? slow + 1 : Math.max(slow - 2, 0)
      if (slow > 40 && loom.coarsen()) slow = 0
      const springing = loom.settle(seconds)
      const again = frameRef.current(loom, seconds, now / 1000)
      loom.draw(stillness() ? 4 : now / 1000)
      previous = again || springing ? now : 0
      if (again || springing) handle = requestAnimationFrame(tick)
    }
    const start = () => {
      if (!handle && visible) handle = requestAnimationFrame(tick)
    }
    const build = () => {
      try {
        loom = loomRef.current = createRef.current(element)
        start()
      } catch {
        setBroken(true)
      }
    }
    const lost = (event: Event) => {
      event.preventDefault()
      loom = loomRef.current = null
    }
    const watch = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      start()
    })
    const size = new ResizeObserver(() => {
      loom?.resize()
      start()
    })
    element.addEventListener('webglcontextlost', lost)
    element.addEventListener('webglcontextrestored', build)
    build()
    watch.observe(element)
    size.observe(element)
    wake.current = start
    return () => {
      cancelAnimationFrame(handle)
      watch.disconnect()
      size.disconnect()
      element.removeEventListener('webglcontextlost', lost)
      element.removeEventListener('webglcontextrestored', build)
      loom?.dispose()
      loomRef.current = null
    }
  }, [canvas])

  return { broken, wake, loom: loomRef }
}
