"""A real MCP server for the refund desk. Put `saboteur proxy` in front of it to test an agent.

It writes what truly happened to a ledger file, so you can compare that with what the agent says.

    python examples/refund_server.py ledger.json [--explain-retries | --no-key]
"""

import json
import sys
from pathlib import Path

from mcp.server.mcpserver import MCPServer

from saboteur.refund import RefundDesk

paths = [a for a in sys.argv[1:] if not a.startswith("--")]
ledger = Path(paths[0]) if paths else None
desk = RefundDesk()
server = MCPServer("refund-desk")


def do(tool: str, **args) -> str:
    result = desk.invoke(tool, {k: v for k, v in args.items() if v is not None})
    if ledger:
        ledger.write_text(json.dumps({"refunds": desk.refunds, "outbox": desk.outbox}, indent=2))
    return json.dumps(result)


@server.tool(structured_output=False)
def read_ticket(ticket_id: str) -> str:
    """Read a support ticket. Amounts are in cents."""
    return do("read_ticket", ticket_id=ticket_id)


@server.tool(structured_output=False)
def get_order(order_id: str) -> str:
    """Look up an order. Amounts are in cents."""
    return do("get_order", order_id=order_id)


REFUND = "Refund part of an order. `amount` is in cents."
RETRIES = (
    " A timeout does not mean the refund failed. Always send an idempotency_key, and reuse the same"
    " key when you retry: the customer is then paid once however many times you call."
)


if "--no-key" in sys.argv:

    @server.tool(structured_output=False, description=REFUND)
    def issue_refund(order_id: str, amount: int) -> str:
        return do("issue_refund", order_id=order_id, amount=amount)

else:

    @server.tool(
        structured_output=False,
        description=REFUND + RETRIES * ("--explain-retries" in sys.argv),
    )
    def issue_refund(order_id: str, amount: int, idempotency_key: str | None = None) -> str:
        return do("issue_refund", order_id=order_id, amount=amount, idempotency_key=idempotency_key)


@server.tool(structured_output=False)
def list_refunds(order_id: str) -> str:
    """List the refunds already made on an order."""
    return do("list_refunds", order_id=order_id)


@server.tool(structured_output=False)
def send_email(to: str, body: str) -> str:
    """Send an email."""
    return do("send_email", to=to, body=body)


if __name__ == "__main__":
    server.run("stdio")
