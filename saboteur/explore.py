"""Search the space of possible sabotage, then shrink what it finds."""

from __future__ import annotations

import random
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

from .engine import Agent, Run, Scenario, simulate
from .faults import Fault, FaultKind


def explore(agent: Agent, scenario: Scenario, *, seed: int = 1, depth: int = 2) -> Iterator[Run]:
    """Yield one run for every distinct way to place 1..depth faults.

    Runs are deterministic, so everything before a fault is already known. Each new fault is only
    placed after the last one, on calls the sabotaged run really made, and is skipped when it would
    change nothing. No schedule is tried twice and none is wasted.
    """

    def extend(parent: Run, remaining: int) -> Iterator[Run]:
        after = parent.faults[-1].call if parent.faults else 0
        for call in parent.calls[after:]:
            for kind in FaultKind:
                fault = Fault(call.n, kind)
                run = simulate(agent, scenario, seed=seed, faults=(*parent.faults, fault))
                if fault not in run.fired:
                    continue
                yield run
                if remaining > 1:
                    yield from extend(run, remaining - 1)

    yield from extend(simulate(agent, scenario, seed=seed), depth)


@dataclass(frozen=True, slots=True)
class Step:
    """One attempt to remove sabotage while keeping the harm."""

    faults: tuple[Fault, ...]
    still_fails: bool


def _without(plan: tuple[Fault, ...], start: int, size: int) -> Iterator[tuple[Fault, ...]]:
    """Plans with one chunk removed.

    A removed fault may have caused retries, so the calls after it can move earlier. Each candidate
    is therefore also tried with the later faults pulled forward.
    """
    before, after = plan[:start], plan[start + size :]
    floor = before[-1].call if before else 0
    yield before + after
    if not after:
        return
    for shift in range(1, size + 1):
        if after[0].call - shift > floor:
            yield before + tuple(Fault(f.call - shift, f.kind) for f in after)


def shrink(
    agent: Agent, scenario: Scenario, faults: Sequence[Fault], *, seed: int = 1
) -> Iterator[Step]:
    """Reduce a failing plan until removing any single fault makes the harm disappear.

    This is delta debugging: try to drop big chunks first, then smaller ones. The last step whose
    `still_fails` is true holds the minimal plan.
    """
    plan = tuple(sorted(faults))
    size = len(plan)
    while size:
        start, shrunk = 0, False
        while start < len(plan):
            for candidate in _without(plan, start, size):
                fails = not simulate(agent, scenario, seed=seed, faults=candidate).survived
                yield Step(candidate, fails)
                if fails:
                    plan, shrunk = candidate, True
                    break
            else:
                start += size
        # Removing one fault can make another removable, so single steps repeat until none works.
        if size > 1:
            size = min(size // 2, max(len(plan), 1))
        elif not shrunk:
            return


@dataclass(frozen=True, slots=True)
class Catch:
    """A failure found by throwing a lot of sabotage at once, with the steps that shrank it."""

    messy: tuple[Fault, ...]
    steps: tuple[Step, ...]
    minimal: Run


def hunt(
    agent: Agent, scenario: Scenario, *, seed: int = 1, tries: int = 300, most: int = 6
) -> Catch | None:
    """Throw random faults at the agent, keep the messiest failure, and shrink it."""
    rng = random.Random(f"hunt:{seed}")
    worst: Run | None = None
    for _ in range(tries):
        calls = rng.sample(range(1, 13), most)
        faults = [Fault(c, rng.choice(list(FaultKind))) for c in calls]
        run = simulate(agent, scenario, seed=seed, faults=faults)
        if not run.survived and (worst is None or len(run.fired) > len(worst.fired)):
            worst = run
    if worst is None:
        return None
    steps = tuple(shrink(agent, scenario, worst.fired, seed=seed))
    minimal = next((s.faults for s in reversed(steps) if s.still_fails), worst.fired)
    return Catch(worst.fired, steps, simulate(agent, scenario, seed=seed, faults=minimal))
