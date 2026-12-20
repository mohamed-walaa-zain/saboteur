import { useState } from 'react'
import { REPO } from './Hero'

/** Counted from examples/results. Each trial is ten runs of a real model through `saboteur proxy`. */
const TRIALS = [
  {
    title: 'Claude Haiku 4.5, ordinary refund tool',
    twice: 10,
    text: 'The answer to the first refund is lost. Every time, the agent sends the refund again and reports success.',
  },
  {
    title: 'Same model, better tool description',
    twice: 0,
    text: 'Two added sentences say that a timeout is not a failure and that retries must reuse a key.',
  },
  {
    title: 'Claude Haiku 5.5, ordinary refund tool',
    twice: 0,
    text: 'The newer model looks up the refund list before it retries, and finds that the first payment went through.',
  },
  {
    title: 'Claude Haiku 5.5, tool without a key',
    twice: 10,
    text: 'The search said that looking first fails when the list is out of date, so this trial adds that fault. Give the tool a key and the same two faults did no harm in 10 runs.',
  },
]

const COMMAND = `uvx --from git+${REPO} saboteur proxy \\
  --fault issue_refund:1:lost_ack \\
  --fault list_refunds:2:stale \\
  --trace run.jsonl \\
  -- your-mcp-server --its-flags`

export function Outro() {
  const [copied, setCopied] = useState(false)
  return (
    <>
      <section className="proof" aria-labelledby="proof-title">
        <div className="lead">
          <h2 id="proof-title">It predicted how a real model would fail</h2>
          <p>
            The agent above is a small fixed program, so its runs can be repeated exactly. To check
            that the lessons carry over, real Claude models handled the same ticket through the same
            sabotage. Each bar is one run. A broken yellow bar paid the customer twice.
          </p>
        </div>
        <div className="proof-grid">
          {TRIALS.map((trial) => (
            <div key={trial.title}>
              <h3>{trial.title}</h3>
              <div
                className="trials"
                role="img"
                aria-label={`${trial.twice} of 10 runs paid the customer twice`}
              >
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} data-bad={i < trial.twice || undefined} />
                ))}
              </div>
              <strong>Paid twice in {trial.twice} of 10</strong>
              <p>{trial.text}</p>
            </div>
          ))}
        </div>
        <p className="small">
          Ten runs each, on one task with a fake payment service, on 20 December 2026. That is
          enough to show the failure is real, not enough to rank models.{' '}
          <a href={`${REPO}/tree/main/examples`}>See every run and repeat the trial</a>.
        </p>
      </section>

      <section className="use" aria-labelledby="use-title">
        <div className="lead">
          <h2 id="use-title">Put it in front of your own agent</h2>
          <p>
            Saboteur stands between any MCP client and any local MCP server. Neither side needs a
            code change. Use a test copy of your tools, because the calls it lets through are real.
          </p>
        </div>
        <div className="use-grid">
          <div>
            <pre tabIndex={0}>
              <code>{COMMAND}</code>
            </pre>
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(COMMAND)
                setCopied(true)
                setTimeout(() => setCopied(false), 1600)
              }}
            >
              {copied ? 'Command copied' : 'Copy command'}
            </button>
          </div>
          <dl>
            <div>
              <dt>Every run can be repeated</dt>
              <dd>
                Time is simulated and every random choice comes from a seed. The address of this
                page is the whole test case.
              </dd>
            </div>
            <div>
              <dt>No run is wasted</dt>
              <dd>
                Faults are only placed on calls the agent really made, and only where they change
                something. That keeps a full three-fault search to about two thousand runs.
              </dd>
            </div>
            <div>
              <dt>The fabric is drawn from scratch</dt>
              <dd>
                Each thread is shaped on the graphics card by hand-written shaders, with no 3D
                library.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <footer>
        <p>
          The story goes that workers stopped the looms by throwing in a wooden shoe, a{' '}
          <i lang="fr">sabot</i>. It is probably not where the word comes from, but it is a good
          idea.
        </p>
        <a href={REPO}>Source on GitHub</a>
        <a href="/api/docs">API reference</a>
      </footer>
    </>
  )
}
