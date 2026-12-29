"""Pure cleanroom tests for Pit 1 local simulated venue catalog (zero closed-source imports)."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from evorealm.pit1_catalog_proxy import CatalogProxy, STRAY_HALL_SN

VENUES = Path("src/evorealm/venues/pit1")


@pytest.mark.anyio
async def test_local_digital_twin_catalog_endpoints(tmp_path):
    proxy = CatalogProxy(
        "order-demo-01",
        tmp_path,
        VENUES / "script.json",
        VENUES / "platform_catalog_map.json",
        digital_twin=True,
        device_sn="glasses-01",
        stray_hall_listed=True,
    )
    transport = httpx.ASGITransport(app=proxy)
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        info = await client.get("/open/agent/queryExplainAgentInfo/order-demo-01")
        assert info.status_code == 200 and info.json()["data"]["deployId"] == "pit1"

        dep = await client.get("/open/explanation/deployment", params={"deployId": "pit1"})
        assert dep.status_code == 200 and dep.json()["data"]["deployId"] == "pit1"

        tree = await client.get("/nav/tree", params={"deploymentId": "pit1"})
        assert tree.status_code == 200 and tree.json()["data"][0]["nodeId"] == "pit1"

        east = await client.get("/nav/bluetooth/location", params={"deploymentId": "pit1", "bluetoothSn": "580"})
        assert east.json()["data"]["area"]["nodeId"] == "east_platform"

        stray = await client.get("/nav/bluetooth/location", params={"deploymentId": "pit1", "bluetoothSn": STRAY_HALL_SN})
        assert stray.json()["data"]["hall"]["nodeId"] == "pit2"

        # Unknown / external proxy paths are strictly blocked locally (no outbound proxy)
        blocked = await client.get("/unknown/external/endpoint")
        assert blocked.status_code == 403

    ev = proxy.evidence()
    assert ev["catalog_source"] == "simulated_script_and_map"
    assert ev["stray_hall_lookup_count"] == 1
    await proxy.client.aclose()
