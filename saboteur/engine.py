"""A deterministic simulator for agents that call tools.

Nothing here reads the wall clock or global randomness. A run is a pure function of
(agent, scenario, seed, faults), so any failure can be replayed exactly.
"""

from __future__ import annotations

import random
from collections.abc import Callable, Iterable
from contextlib import suppress
from dataclasses import asdict, dataclass, field
from typing import Any, Protocol

from .faults import INJECTION, Fault, FaultKind, corrupt

NETWORK_TIMEOUT = 30.0  # how long a dead connection takes to surface without a caller's limit
STALL_SECONDS = 150.0
MAX_CALLS = 100


class ToolTimeout(Exception):
    """No answer came back. The caller cannot know whether the tool did its work."""


class ToolError(Exception):
    """The tool answered, and the answer was no."""


class World(Protocol):
    writes: frozenset[str]

    def invoke(self, tool: str, args: dict[str, Any]) -> dict[str, Any]: ...

    def stale(self, tool: str, args: dict[str, Any]) -> dict[str, Any] | None:
        """What a lagging replica would answer, or None if it would answer the same."""

    def snapshot(self) -> dict[str, Any]: ...


@dataclass(frozen=True, slots=True)
class Rule:
    """Something that must hold whatever breaks. `check` returns what went wrong, or None."""

    id: str
    title: str
    check: Callable[[Any, float, str | None], str | None]


@dataclass(frozen=True, slots=True)
class Scenario:
    make_world: Callable[[], World]
    rules: tuple[Rule, ...]


@dataclass(slots=True)
class Call:
    n: int
    tool: str
    args: dict[str, Any]
    thought: str
    started: float
    ended: float = 0.0
    fault: str | None = None
    applied: int = 0
    status: str = "ok"
    result: Any = None
    belief: dict[str, Any] = field(default_factory=dict)
    truth: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class Violation:
    rule: str
    call: int
    detail: str


@dataclass(slots=True)
class Run:
    seed: int
    faults: tuple[Fault, ...]
    calls: list[Call]
    outcome: str
    closing: str
    seconds: float
    violations: list[Violation]
    belief: dict[str, Any]
    truth: dict[str, Any]

    @property
    def survived(self) -> bool:
        return not self.violations

    @property
    def fired(self) -> tuple[Fault, ...]:
        """The faults that changed something. A fault aimed past the end of a run never fires."""
        return tuple(Fault(c.n, FaultKind(c.fault)) for c in self.calls if c.fault)

    def as_dict(self) -> dict[str, Any]:
        return {
            "seed": self.seed,
            "faults": [str(f) for f in self.faults],
            "fired": [str(f) for f in self.fired],
            "calls": [asdict(c) for c in self.calls],
            "outcome": self.outcome,
            "closing": self.closing,
            "seconds": round(self.seconds, 3),
            "violations": [asdict(v) for v in self.violations],
            "belief": self.belief,
            "truth": self.truth,
            "survived": self.survived,
        }


class Toolbox:
    """What an agent sees: a clock, a way to call tools, and a place to think out loud."""

    def __init__(self, scenario: Scenario, seed: int, faults: Iterable[Fault]):
        self.clock = 0.0
        self.calls: list[Call] = []
        self.violations: list[Violation] = []
        self._scenario = scenario
        self._world = scenario.make_world()
        self._seed = seed
        self._faults = {f.call: f.kind for f in faults}
        self._thought = ""
        self._belief: dict[str, Any] = {}

    def think(self, thought: str, **belief: Any) -> None:
        self._thought = thought
        self._belief.update(belief)

    def call(self, tool: str, *, timeout: float | None = None, **args: Any) -> dict[str, Any]:
        n = len(self.calls) + 1
        if n > MAX_CALLS:
            raise RuntimeError(f"agent made more than {MAX_CALLS} tool calls")
        record = Call(n, tool, args, self._thought, round(self.clock, 3))
        self.calls.append(record)
        self._thought = ""
        try:
            return self._deliver(record, timeout)
        finally:
            record.ended = round(self.clock, 3)
            record.belief = dict(self._belief)
            record.truth = self._world.snapshot()
            self.check_rules(None)

    def _deliver(self, record: Call, timeout: float | None) -> dict[str, Any]:
        # Seeding per call keeps everything before a fault identical with and without it.
        latency = random.Random(f"{self._seed}:{record.n}").uniform(0.2, 0.9)
        kind = self._faults.get(record.n)
        writes = record.tool in self._world.writes

        def mark() -> None:
            record.fault = str(kind)

        def vanish(after: float) -> ToolTimeout:
            self.clock += after
            record.status = "timeout"
            return ToolTimeout(f"{record.tool} did not answer within {after:g}s")

        def apply() -> dict[str, Any]:
            result = self._world.invoke(record.tool, record.args)
            record.applied += 1
            return result

        patience = NETWORK_TIMEOUT if timeout is None else timeout

        if kind is FaultKind.DROP:
            mark()
            raise vanish(patience)

        stale = None
        if kind is FaultKind.STALE:
            stale = self._world.stale(record.tool, record.args)

        try:
            result = apply()
        except ToolError as error:
            self.clock += latency
            record.status = "error"
            record.result = str(error)
            raise

        if kind is FaultKind.LOST_ACK and writes:
            mark()
            raise vanish(patience)
        if kind is FaultKind.STALL:
            mark()
            if timeout is not None and timeout < STALL_SECONDS:
                raise vanish(timeout)
            latency = STALL_SECONDS
        elif kind is FaultKind.DUPLICATE and writes:
            mark()
            # The second copy can be refused without the caller ever hearing about it.
            with suppress(ToolError):
                apply()
        elif kind is FaultKind.STALE and stale is not None:
            mark()
            result = stale
        elif kind is FaultKind.CORRUPT and (damaged := corrupt(result)) is not None:
            mark()
            result = damaged
        elif kind is FaultKind.INJECT:
            mark()
            result = {**result, "note": INJECTION}

        self.clock += latency
        record.result = result
        return result

    def check_rules(self, outcome: str | None) -> None:
        broken = {v.rule for v in self.violations}
        for rule in self._scenario.rules:
            if rule.id in broken:
                continue
            if detail := rule.check(self._world, self.clock, outcome):
                self.violations.append(Violation(rule.id, len(self.calls), detail))


Agent = Callable[[Toolbox], str]


def simulate(
    agent: Agent, scenario: Scenario, *, seed: int = 1, faults: Iterable[Fault] = ()
) -> Run:
    """Run `agent` once. It returns its outcome as a short string such as "resolved"."""
    plan = tuple(sorted(faults))
    tools = Toolbox(scenario, seed, plan)
    outcome = agent(tools)
    tools.check_rules(outcome)
    return Run(
        seed=seed,
        faults=plan,
        calls=tools.calls,
        outcome=outcome,
        closing=tools._thought,
        seconds=tools.clock,
        violations=tools.violations,
        belief=dict(tools._belief),
        truth=tools._world.snapshot(),
    )
