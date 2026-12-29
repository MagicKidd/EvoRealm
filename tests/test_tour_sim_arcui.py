"""Exercise the Studio's offline ES modules and the actual local route/engine boundary."""

import asyncio
import json
import subprocess
from pathlib import Path

import httpx
import pytest

from evorealm.studio.server import create_app


@pytest.fixture(scope="module")
def routes():
    root = Path(__file__).resolve().parents[1]
    output = subprocess.check_output(
        ["node", "--experimental-default-type=module", "tests/tour_sim_arcui.mjs"], cwd=root
    )
    specs = json.loads(output)
    assert len(specs) == 12
    return {spec["route_id"]: spec for spec in specs}


@pytest.mark.parametrize("venue", ["pit1", "asian_art_sf"])
@pytest.mark.parametrize("style", ["mix", "crowd", "chaos", "fast", "deep", "surge50"])
def test_generated_route_execution(tmp_path, routes, venue, style):
    spec = routes[f"custom_{venue}_{style}_4613"]
    app = create_app(artifacts=tmp_path, offline=True)

    async def execute():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1"
        ) as client:
            saved = await client.post("/api/routes", json=spec)
            assert saved.status_code == 200 and saved.json() == spec
            fetched = await client.get(f"/api/routes/{spec['route_id']}")
            assert fetched.status_code == 200 and fetched.json()["duration_s"] == spec["duration_s"]

    asyncio.run(execute())
