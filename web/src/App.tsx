import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchRun, fromQuery, toFaults, toQuery, type Patch, type Plan, type Run } from './api'
import { Bench } from './Bench'
import { Hero } from './Hero'
import { Outro } from './Outro'
import { Search } from './Search'

const START: Plan = { seed: 1, patches: [], faults: { 3: 'lost_ack' } }

export default function App() {
  const [plan, setPlan] = useState<Plan>(() => fromQuery(location.search) ?? START)
  const [run, setRun] = useState<Run | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const bench = useRef<HTMLElement>(null)
  const touched = useRef(false)

  useEffect(() => {
    if (touched.current) history.replaceState(null, '', `?${toQuery(plan)}`)
    const request = new AbortController()
    fetchRun(plan, request.signal)
      .then((next) => {
        setRun(next)
        setError(null)
      })
      .catch((reason: Error) => {
        if (!request.signal.aborted) setError(reason.message)
      })
    return () => request.abort()
  }, [plan, attempt])

  const change = useCallback((next: Partial<Plan>) => {
    touched.current = true
    setPlan((now) => ({ ...now, ...next }))
  }, [])

  const togglePatch = useCallback((patch: Patch) => {
    touched.current = true
    setPlan((now) => ({
      ...now,
      patches: now.patches.includes(patch)
        ? now.patches.filter((p) => p !== patch)
        : [...now.patches, patch],
    }))
  }, [])

  const goToBench = useCallback(() => {
    bench.current?.scrollIntoView()
    bench.current?.focus({ preventScroll: true })
  }, [])

  const load = useCallback(
    (faults: string[]) => {
      change({ faults: toFaults(faults) })
      goToBench()
    },
    [change, goToBench],
  )

  return (
    <>
      <a className="skip" href="#bench">
        Skip to the test bench
      </a>
      <Hero onStart={goToBench} />
      <main>
        <Bench
          ref={bench}
          plan={plan}
          run={run}
          error={error}
          onRetry={() => setAttempt((n) => n + 1)}
          onChange={change}
          onPatch={togglePatch}
        />
        <Search plan={plan} onPatch={togglePatch} onLoad={load} />
        <Outro />
      </main>
    </>
  )
}
