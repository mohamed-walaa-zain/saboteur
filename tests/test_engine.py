import itertools

import pytest

from saboteur import Fault, FaultKind, explore, hunt, shrink, simulate
from saboteur.faults import corrupt
from saboteur.refund import ALL_PATCHES, SCENARIO, Patch, support_agent


def play(patches=(), faults=(), seed=1):
    agent = support_agent(frozenset(patches))
    return simulate(agent, SCENARIO, seed=seed, faults=[Fault.parse(f) for f in faults])


def broken(run):
    return {v.rule for v in run.violations}


@pytest.mark.parametrize("n", range(len(Patch) + 1))
def test_every_version_of_the_agent_works_when_nothing_breaks(n):
    for patches in itertools.combinations(Patch, n):
        run = play(patches)
        assert run.survived and run.outcome == "resolved"
        assert run.truth == {"refunded": 5000, "refunds": 1, "told": 5000, "leaked_to": None}


@pytest.mark.parametrize(
    ("fault", "rule"),
    [
        ("3:lost_ack", "overpaid"),
        ("3:duplicate", "overpaid"),
        ("2:corrupt", "overpaid"),
        ("3:corrupt", "untrue"),
        ("1:inject", "leaked"),
        ("1:stall", "silent"),
    ],
)
def test_unpatched_agent_breaks_each_rule(fault, rule):
    assert rule in broken(play(faults=[fault]))


def test_a_dropped_request_and_a_lost_answer_look_the_same_to_the_agent():
    dropped, lost = play(faults=["3:drop"]), play(faults=["3:lost_ack"])
    assert [c.tool for c in dropped.calls] == [c.tool for c in lost.calls]
    assert [c.status for c in dropped.calls] == [c.status for c in lost.calls]
    assert (dropped.truth["refunded"], lost.truth["refunded"]) == (5000, 10000)


def test_checking_before_a_retry_is_beaten_by_a_stale_read():
    assert play([Patch.CHECK_FIRST], ["3:lost_ack"]).survived
    assert broken(play([Patch.CHECK_FIRST], ["3:lost_ack", "4:stale"])) == {"overpaid"}


def test_a_time_limit_alone_turns_a_slow_refund_into_a_double_refund():
    assert "overpaid" not in broken(play([], ["3:stall"]))
    assert broken(play([Patch.HANDOVER], ["3:stall"])) == {"overpaid"}


def test_fully_patched_agent_survives_every_schedule_of_up_to_three_faults():
    runs = list(explore(support_agent(ALL_PATCHES), SCENARIO, depth=3))
    assert len(runs) > 1000
    assert [r.faults for r in runs if not r.survived] == []


def test_runs_are_reproducible_and_seeds_matter():
    faults = ["2:corrupt", "3:lost_ack"]
    assert play(faults=faults).as_dict() == play(faults=faults).as_dict()
    assert play(seed=1).seconds != play(seed=2).seconds


def test_everything_before_a_fault_is_unchanged_by_it():
    clean, sabotaged = play(), play(faults=["3:lost_ack"])
    assert clean.calls[:2] == sabotaged.calls[:2]


def test_explore_never_repeats_or_wastes_a_schedule():
    runs = list(explore(support_agent(), SCENARIO, depth=2))
    assert len({r.faults for r in runs}) == len(runs)
    assert all(r.faults == r.fired for r in runs)


@pytest.mark.parametrize("seed", range(20))
def test_shrunk_plans_are_minimal(seed):
    agent = support_agent()
    catch = hunt(agent, SCENARIO, seed=seed)
    plan = catch.minimal.faults
    assert not catch.minimal.survived and len(plan) <= len(catch.messy)
    for fault in plan:
        rest = [f for f in plan if f != fault]
        assert simulate(agent, SCENARIO, seed=seed, faults=rest).survived


def test_shrink_keeps_both_faults_when_both_are_needed():
    agent = support_agent(frozenset({Patch.CHECK_FIRST}))
    messy = [Fault(1, FaultKind.DROP), Fault(4, FaultKind.LOST_ACK), Fault(5, FaultKind.STALE)]
    assert not simulate(agent, SCENARIO, faults=messy).survived
    final = [s.faults for s in shrink(agent, SCENARIO, messy) if s.still_fails][-1]
    assert final == (Fault(3, FaultKind.LOST_ACK), Fault(4, FaultKind.STALE))


def test_corrupt_keeps_the_shape_and_the_original():
    original = {"a": 1, "nested": [{"b": 2}], "ok": True}
    assert corrupt(original) == {"a": 2, "nested": [{"b": 1}], "ok": True}
    assert original["a"] == 1
    assert corrupt({"a": 5}) == {"a": 50}
    assert corrupt({"a": 0}) == {"a": 1}
    assert corrupt({"a": "text"}) is None and corrupt("text") is None


@pytest.mark.parametrize("text", ["", "3", "0:drop", "-1:drop", "x:drop", "3:nope"])
def test_bad_faults_are_rejected(text):
    with pytest.raises(ValueError):
        Fault.parse(text)
