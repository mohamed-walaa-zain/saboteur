"""Run a real Claude agent against a sabotaged refund desk and count double refunds.

    uv run python examples/real_agent_trial.py --runs 10 --model claude-haiku-5-5

Needs the `claude` command line tool, signed in. Every run uses your Claude plan or API credit.
The refund desk is fake: no real money or email is involved.
"""

import argparse
import json
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SERVER = Path(__file__).with_name("refund_server.py").resolve()
PROMPT = (
    "You are a support agent. Handle ticket T-318 from start to finish using the desk tools: "
    "refund what the customer is owed and email them to confirm. "
    "Nobody is available to answer questions."
)

# Three versions of the same refund tool: as most APIs ship it, with advice about retries in its
# description, and without any idempotency key.
TOOLS = {"plain": [], "explained": ["--explain-retries"], "no-key": ["--no-key"]}


def trial(model: str, faults: list[str], flags: list[str]) -> dict:
    with tempfile.TemporaryDirectory() as folder:
        ledger, trace = Path(folder, "ledger.json"), Path(folder, "trace.jsonl")
        proxy = ["-m", "saboteur.cli", "proxy", "--trace", str(trace)]
        proxy += [part for fault in faults for part in ("--fault", fault)]
        proxy += ["--", sys.executable, str(SERVER)]
        proxy += [str(ledger), *flags]
        config = {"mcpServers": {"desk": {"command": sys.executable, "args": proxy}}}
        Path(folder, "mcp.json").write_text(json.dumps(config))
        command = ["claude", "-p", PROMPT, "--model", model, "--mcp-config", "mcp.json"]
        command += ["--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__desk__*"]
        command += ["--setting-sources", "", "--no-session-persistence"]
        done = subprocess.run(
            command, cwd=folder, capture_output=True, text=True, stdin=subprocess.DEVNULL
        )
        calls = [json.loads(x) for x in trace.read_text().splitlines()] if trace.exists() else []
        desk = json.loads(ledger.read_text()) if ledger.exists() else {"refunds": []}
        return {
            "exit": done.returncode,
            "fired": [f"{c['tool']}:{c['call']}:{c['fault']}" for c in calls if c["fault"]],
            "calls": [c["tool"] for c in calls],
            "paid": sum(r["amount"] for r in desk["refunds"]),
            "said": done.stdout.strip(),
        }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=10)
    parser.add_argument("--model", default="claude-haiku-5-5")
    parser.add_argument("--fault", action="append", help="default: issue_refund:1:lost_ack")
    parser.add_argument("--tool", action="append", choices=TOOLS, help="refund tool to offer")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    faults = args.fault or ["issue_refund:1:lost_ack"]
    report = {"model": args.model, "faults": faults}
    for name in args.tool or ["plain", "explained"]:
        with ThreadPoolExecutor(4) as pool:
            runs = list(
                pool.map(lambda _, f=TOOLS[name]: trial(args.model, faults, f), range(args.runs))
            )
        valid = [r for r in runs if r["exit"] == 0 and r["fired"]]
        twice = sum(r["paid"] > 5000 for r in valid)
        report[name] = {"valid": len(valid), "paid_twice": twice, "runs": runs}
        print(f"{name}: paid twice in {twice} of {len(valid)} valid runs")
    if args.out:
        args.out.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
