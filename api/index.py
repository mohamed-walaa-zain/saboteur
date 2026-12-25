"""HTTP API. Every response is a pure function of its URL, so the CDN can keep it."""

from __future__ import annotations

from functools import cache
from typing import Annotated

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.responses import JSONResponse

from saboteur.engine import simulate
from saboteur.explore import explore, hunt
from saboteur.faults import Fault
from saboteur.refund import SCENARIO, Patch, support_agent

app = FastAPI(title="Saboteur", docs_url="/api/docs", openapi_url="/api/openapi.json")

# Seeds times patch sets is all the work a stranger can ask for, so the range stays small.
# The command line takes any seed.
Seed = Annotated[int, Query(ge=0, le=99)]
Patches = Annotated[list[Patch], Query(max_length=len(Patch))]
DEPTH = 3


def keep(response: Response) -> None:
    # Vercel drops its cache on every deployment, so a new engine never serves old answers.
    response.headers["Cache-Control"] = "public, max-age=0, s-maxage=31536000"


@app.get("/api/run")
def run(
    response: Response,
    seed: Seed = 1,
    patch: Patches = [],  # noqa: B006 - FastAPI copies defaults
    fault: Annotated[list[str], Query(max_length=12)] = [],  # noqa: B006
) -> dict:
    """Simulate the refund agent once."""
    try:
        faults = [Fault.parse(text) for text in fault]
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    if len({f.call for f in faults}) < len(faults):
        raise HTTPException(422, "a call can carry only one fault")
    keep(response)
    return simulate(support_agent(frozenset(patch)), SCENARIO, seed=seed, faults=faults).as_dict()


@app.get("/api/hunt")
def search(seed: Seed = 1, patch: Patches = []) -> Response:  # noqa: B006
    """Try every schedule of up to three faults, then shrink one messy failure."""
    response = Response(_search(seed, frozenset(patch)), media_type="application/json")
    keep(response)
    return response


# The CDN alone is not enough: an unknown parameter or an Authorization header goes around it.
@cache
def _search(seed: int, patches: frozenset[Patch]) -> bytes:
    agent = support_agent(patches)
    runs = [
        {
            "faults": " ".join(map(str, r.faults)),
            "broke": r.violations[0].rule if r.violations else None,
        }
        for r in explore(agent, SCENARIO, seed=seed, depth=DEPTH)
    ]
    catch = hunt(agent, SCENARIO, seed=seed)
    found = {
        "depth": DEPTH,
        "total": len(runs),
        "survived": sum(r["broke"] is None for r in runs),
        "runs": runs,
        "catch": catch
        and {
            "messy": [str(f) for f in catch.messy],
            "steps": [
                {"faults": [str(f) for f in s.faults], "still_fails": s.still_fails}
                for s in catch.steps
            ],
            "minimal": [str(f) for f in catch.minimal.faults],
            "detail": catch.minimal.violations[0].detail,
        },
    }
    return JSONResponse(found).body
