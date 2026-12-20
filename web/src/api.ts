export type FaultKind = 'drop' | 'lost_ack' | 'duplicate' | 'stall' | 'stale' | 'corrupt' | 'inject'

export type Patch = 'idempotency' | 'check_first' | 'cross_check' | 'quarantine' | 'handover'
export type RuleId = 'overpaid' | 'untrue' | 'leaked' | 'silent'

export interface Truth {
  refunded: number
  refunds: number
  told: number | null
  leaked_to: string | null
}

export interface Call {
  n: number
  tool: string
  args: Record<string, string | number>
  thought: string
  started: number
  ended: number
  fault: FaultKind | null
  applied: number
  status: 'ok' | 'timeout' | 'error'
  result: unknown
  belief: { refunded?: number }
  truth: Truth
}

export interface Violation {
  rule: RuleId
  call: number
  detail: string
}

export interface Run {
  seed: number
  faults: string[]
  fired: string[]
  calls: Call[]
  outcome: 'resolved' | 'handed_off' | 'gave_up'
  closing: string
  seconds: number
  violations: Violation[]
  survived: boolean
}

export interface Hunt {
  depth: number
  total: number
  survived: number
  runs: { faults: string; broke: RuleId | null }[]
  catch: {
    messy: string[]
    steps: { faults: string[]; still_fails: boolean }[]
    minimal: string[]
    detail: string
  } | null
}

/** The whole state of the bench. It lives in the address bar, so every run can be shared. */
export interface Plan {
  seed: number
  patches: Patch[]
  faults: Record<number, FaultKind>
}

export const FAULT_KINDS: FaultKind[] = [
  'lost_ack',
  'drop',
  'duplicate',
  'stall',
  'stale',
  'corrupt',
  'inject',
]
export const PATCHES: Patch[] = [
  'handover',
  'check_first',
  'idempotency',
  'cross_check',
  'quarantine',
]

export function toFaults(list: string[]): Plan['faults'] {
  const faults: Plan['faults'] = {}
  for (const text of list) {
    const [call, kind] = text.split(':')
    if (/^[1-9]\d?$/.test(call) && FAULT_KINDS.includes(kind as FaultKind))
      faults[Number(call)] = kind as FaultKind
  }
  return faults
}

export function toQuery(plan: Plan): string {
  const query = new URLSearchParams({ seed: String(plan.seed) })
  for (const patch of PATCHES) if (plan.patches.includes(patch)) query.append('patch', patch)
  for (const [call, kind] of Object.entries(plan.faults)) query.append('fault', `${call}:${kind}`)
  return query.toString().replaceAll('%3A', ':')
}

export function fromQuery(search: string): Plan | null {
  const query = new URLSearchParams(search)
  if (![...query.keys()].some((key) => ['seed', 'patch', 'fault'].includes(key))) return null
  const seed = Number(query.get('seed') ?? 1)
  return {
    seed: Number.isInteger(seed) && seed >= 0 && seed <= 999_999 ? seed : 1,
    patches: PATCHES.filter((patch) => query.getAll('patch').includes(patch)),
    faults: toFaults(query.getAll('fault').slice(0, 12)),
  }
}

async function get<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`The engine answered ${response.status}.`)
  return response.json()
}

export const fetchRun = (plan: Plan, signal: AbortSignal) =>
  get<Run>(`/api/run?${toQuery(plan)}`, signal)

export const fetchHunt = (plan: Plan, signal: AbortSignal) =>
  get<Hunt>(`/api/hunt?${toQuery({ ...plan, faults: {} })}`, signal)
