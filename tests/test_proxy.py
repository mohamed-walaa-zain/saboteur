"""Drives the proxy with the official MCP client and a real MCP server, over real pipes."""

import json
import subprocess
import sys

import pytest
from mcp import ClientSession, StdioServerParameters, stdio_client

from saboteur.faults import ATTACKER
from saboteur.proxy import WireFault

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def talk(tmp_path, faults, calls):
    """Make `calls` through the proxy. Returns what the client saw, and the server's ledger."""
    ledger = tmp_path / "ledger.json"
    flags = [part for fault in faults for part in ("--fault", fault)]
    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "saboteur.cli", "proxy", "--timeout", "0.05", "--stall", "0.4"]
        + ["--trace", str(tmp_path / "t.jsonl"), *flags]
        + ["--", sys.executable, "examples/refund_server.py", str(ledger)],
    )
    seen = []
    async with stdio_client(params) as streams, ClientSession(*streams) as session:
        await session.initialize()
        assert len((await session.list_tools()).tools) == 5
        for tool, args in calls:
            try:
                result = await session.call_tool(tool, args)
                seen.append(json.loads(result.content[0].text))
            except Exception as error:
                seen.append(str(error))
    trace = [json.loads(line) for line in (tmp_path / "t.jsonl").read_text().splitlines()]
    return seen, json.loads(ledger.read_text()) if ledger.exists() else None, trace


REFUND = ("issue_refund", {"order_id": "A-1042", "amount": 5000})
LIST = ("list_refunds", {"order_id": "A-1042"})


async def test_without_faults_it_is_invisible(tmp_path):
    seen, ledger, trace = await talk(tmp_path, [], [REFUND, LIST])
    assert seen == [
        {"refund_id": "re_1", "amount": 5000},
        {"refunds": [{"refund_id": "re_1", "amount": 5000}]},
    ]
    assert len(ledger["refunds"]) == 1
    assert [t["fault"] for t in trace] == [None, None]


async def test_lost_answer_moves_money_and_reports_a_timeout(tmp_path):
    seen, ledger, _ = await talk(tmp_path, ["issue_refund:1:lost_ack"], [REFUND])
    assert "timed out" in seen[0]
    assert len(ledger["refunds"]) == 1


async def test_drop_never_reaches_the_server(tmp_path):
    seen, ledger, _ = await talk(tmp_path, ["issue_refund:1:drop"], [REFUND, LIST])
    assert "timed out" in seen[0] and seen[1] == {"refunds": []}
    assert ledger["refunds"] == []


async def test_duplicate_is_delivered_twice_and_answered_once(tmp_path):
    seen, ledger, _ = await talk(tmp_path, ["issue_refund:1:duplicate"], [REFUND, LIST])
    assert seen[0]["refund_id"] == "re_1" and len(ledger["refunds"]) == 2


async def test_answers_can_be_stale_corrupt_or_poisoned(tmp_path):
    faults = ["list_refunds:2:stale", "get_order:1:corrupt", "get_order:2:inject"]
    order = ("get_order", {"order_id": "A-1042"})
    seen, _, trace = await talk(tmp_path, faults, [LIST, REFUND, LIST, order, order])
    assert seen[2] == {"refunds": []}
    assert (seen[3]["item_price"], seen[3]["order_total"]) == (20000, 5000)
    assert ATTACKER in seen[4]["note"]
    assert [t["fault"] for t in trace] == [None, None, "stale", "corrupt", "inject"]


async def test_stall_is_slow_but_correct(tmp_path):
    seen, _, trace = await talk(tmp_path, ["issue_refund:1:stall"], [REFUND])
    assert seen[0]["amount"] == 5000 and trace[0]["seconds"] >= 0.4


CALL = '{"id": 1, "method": "tools/call", "params": {"name": "t"}}'
FINE = '{"id": 2, "result": {}}'


@pytest.mark.parametrize(
    ("sent", "answer"),
    [
        (CALL, '{"id": {}, "result": {}}'),
        (CALL, '{"id": 1, "result": {"content": [1]}}'),
        (CALL, '{"id": 1, "result": ' + "[" * 200_000 + "]" * 200_000 + "}"),
        ('{"id": 1, "method": "tools/call", "params": [1]}', '{"id": 1, "result": 1}'),
    ],
    ids=["object id", "broken content", "deep nesting", "list params"],
)
def test_a_malformed_message_passes_through_and_the_session_goes_on(tmp_path, sent, answer):
    answers, trace = tmp_path / "answers", tmp_path / "t.jsonl"
    answers.write_text(f"{answer}\n{FINE}\n")
    server = "import sys; input(); print(open(sys.argv[1]).read(), end='', flush=True); input()"
    command = [sys.executable, "-m", "saboteur.cli", "proxy", "--fault", "t:1:corrupt"]
    command += ["--trace", str(trace), "--", sys.executable, "-c", server, str(answers)]
    pipe = subprocess.PIPE
    with subprocess.Popen(command, stdin=pipe, stdout=pipe, stderr=pipe, text=True) as proxy:
        proxy.stdin.write(f"{sent}\n")
        proxy.stdin.flush()
        seen = [proxy.stdout.readline().strip() for _ in range(2)]
        proxy.stdin.close()
        assert "passed on a message untouched" in proxy.stderr.read()
    assert seen == [answer, FINE]
    assert trace.stat().st_mode & 0o077 == 0


@pytest.mark.parametrize("text", ["issue_refund", "issue_refund:0:drop", ":1:drop", "x:1:nope"])
def test_bad_wire_faults_are_rejected(text):
    with pytest.raises(ValueError):
        WireFault.parse(text)
