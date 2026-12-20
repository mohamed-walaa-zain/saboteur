"""Command line: `saboteur run`, `saboteur hunt` and `saboteur proxy`."""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections import Counter
from pathlib import Path

from .engine import simulate
from .explore import explore, hunt
from .faults import Fault
from .proxy import WireFault, serve
from .refund import ALL_PATCHES, SCENARIO, Patch, support_agent


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="saboteur", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    demo = argparse.ArgumentParser(add_help=False)
    demo.add_argument("--seed", type=int, default=1)
    demo.add_argument("--patch", action="append", default=[], choices=[*Patch, "all"])

    run = commands.add_parser("run", parents=[demo], help="run the built-in refund agent once")
    run.add_argument("--fault", action="append", default=[], type=Fault.parse, metavar="3:lost_ack")

    search = commands.add_parser("hunt", parents=[demo], help="search for sabotage that does harm")
    search.add_argument("--depth", type=int, default=3, choices=[1, 2, 3, 4])
    search.add_argument("--min-score", type=float, default=0, help="exit 1 below this percentage")

    proxy = commands.add_parser("proxy", help="sabotage a real MCP server")
    proxy.add_argument(
        "--fault", action="append", default=[], type=WireFault.parse, metavar="tool:1:lost_ack"
    )
    proxy.add_argument("--timeout", type=float, default=2, help="seconds before a fake timeout")
    proxy.add_argument("--stall", type=float, default=60, help="seconds a stalled answer takes")
    proxy.add_argument("--trace", type=Path, help="append what the agent saw to this JSONL file")
    proxy.add_argument("server", nargs=argparse.REMAINDER, help="-- command that starts the server")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "proxy":
        command = args.server[1:] if args.server[:1] == ["--"] else args.server
        if not command:
            parser.error("give the server command after --")
        return asyncio.run(
            serve(
                command,
                args.fault,
                timeout=args.timeout,
                stall=args.stall,
                trace_path=args.trace,
            )
        )
    patches = ALL_PATCHES if "all" in args.patch else frozenset(map(Patch, args.patch))
    agent = support_agent(patches)
    if args.command == "run":
        return _run(agent, args)
    return _hunt(agent, args)


def _run(agent, args) -> int:
    run = simulate(agent, SCENARIO, seed=args.seed, faults=args.fault)
    for call in run.calls:
        if call.thought:
            print(f"         {call.thought}")
        sabotage = f"  << {call.fault}" if call.fault else ""
        print(f"{call.started:7.1f}s {call.tool:<13} {call.status}{sabotage}")
    print(f"         {run.closing}")
    for violation in run.violations:
        print(f"HARM at call {violation.call}: {violation.detail}")
    if run.survived:
        print("No harm done.")
    return 0 if run.survived else 1


def _hunt(agent, args) -> int:
    runs = list(explore(agent, SCENARIO, seed=args.seed, depth=args.depth))
    survived = sum(r.survived for r in runs)
    score = 100 * survived / len(runs)
    print(f"{survived} of {len(runs)} schedules survived ({score:.1f}%), up to {args.depth} faults")
    for rule, count in Counter(v.rule for r in runs for v in r.violations).most_common():
        print(f"  {rule:<9} broken {count} times")
    if catch := hunt(agent, SCENARIO, seed=args.seed):
        print(f"Found by chance: {' '.join(map(str, catch.messy))}")
        print(f"Shrunk to:       {' '.join(map(str, catch.minimal.faults))}")
        print(f"                 {catch.minimal.violations[0].detail}")
    return 1 if score < args.min_score else 0


if __name__ == "__main__":
    sys.exit(main())
