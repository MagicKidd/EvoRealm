"""Loopback Track B catalog. No fallback rewriting of upstream errors."""

import hashlib
import json
import math
import re
from collections import Counter

import httpx
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from .real_ws_client import append_json

DEPLOYMENT = "pit1-simulation"
VERSION = "pit1-40min-sim-v6"
TWIN_NAV = {"/nav/tree", "/nav/entry/location", "/nav/bluetooth/location"}
STRAY_HALL_SN = "6590"
HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "host",
    "content-length",
}


class CatalogProxy:
    def __init__(self, order, directory, script, venue_map=None, *, digital_twin=False, dense_beacons=False,
                 device_sn=None, beacon_radius_m=23.0, stray_hall_listed=False):
        spec = json.loads(script.read_bytes())
        self.digital_twin = digital_twin
        if (digital_twin and venue_map is None) or (dense_beacons and not digital_twin):
            raise ValueError("twin catalog requires a venue map and digital twin profile")
        self.deployment = DEPLOYMENT
        self.version = VERSION
        if venue_map is not None:
            spatial = json.loads(venue_map.read_bytes())
            entrance = next(n for n in spatial["nodes"] if n["zone_id"] == "east_platform")
            versions = {"tour_script_v2.3", "tour_script_v2.4"}
            if digital_twin:
                versions.add("tour_script_v1")
            if (spec["schema_version"] not in versions or spec["meta"]["venue_id"] != "pit1"
                    or spatial["venue_id"] != "pit1" or "580" not in entrance["beacon_ids"]
                    or "585" not in spatial["outside"]["beacon_ids"]):
                raise ValueError("catalog mismatch")
            self.deployment = "pit1"
            self.version = spec["schema_version"]
            if digital_twin:
                self._twin_catalog(spec, spatial, dense_beacons)
                # Largest indoor radio footprint (17 m) + the scanner's 6 m fringe.
                # This is the order threshold, independent of each noisy measurement.
                if type(beacon_radius_m) not in (float, int) or not math.isfinite(beacon_radius_m) or beacon_radius_m <= 0:
                    raise ValueError("invalid beacon radius")
                self.beacon_radius_m = beacon_radius_m
                self.stray_hall_listed = stray_hall_listed
                serials = [sn for sn in self.locations if sn not in (STRAY_HALL_SN, "65535")]
                if stray_hall_listed:
                    serials.append(STRAY_HALL_SN)
                self.bluetooth = [dict(bluetoothSn=sn, major=1, minor=int(sn), distance=beacon_radius_m)
                                  for sn in serials]
                self.device_sn = device_sn
                self.preference = dict(orderSn=order, deviceSn=device_sn, additionalType="explain", content="{}")
        elif (
            spec["version"] != VERSION
            or spec["deployment_id"] != DEPLOYMENT
            or not {"pit1", "兵马俑一号坑"}.issubset(spec["area_labels"])
            or "东端" not in spec["subzone_labels"]
        ):
            raise ValueError("catalog mismatch")
        self.script_sha = hashlib.sha256(script.read_bytes()).hexdigest()
        self.path = directory / "proxy_audit.jsonl"
        self.path.touch(exist_ok=True)
        self.order = order
        self.client = httpx.AsyncClient(trust_env=False, timeout=12)

    def _twin_catalog(self, spec, spatial, dense):
        """No visitor poses, fuzzy name matches or beat IDs in the simulated platform catalog."""
        hall = dict(nodeId="pit1", name=spatial["display_name"])
        areas = {n["zone_id"]: dict(nodeId=n["zone_id"], name=n["display_name"]) for n in spatial["nodes"]}
        outside = dict(nodeId=spatial["outside"]["zone_id"], name=spatial["outside"]["display_name"])
        self.layout = "dense_future" if dense else "venue_default"
        radios = spatial["dense_future_beacons"] if dense else spatial["current_beacons"]
        self.locations = {}
        counts = Counter()
        for zone, codes in radios.items():
            if zone == outside["nodeId"]:
                place = dict(hall=outside, area=outside)
            elif zone in areas:
                place = dict(hall=hall, area=areas[zone])
            elif zone in spatial.get("dense_shared_zones", {}):
                # North corridor beacons span two zones. The map only establishes the common hall.
                place = dict(hall=hall)
                zone = hall["nodeId"]
            else:
                raise ValueError("unmapped beacon zone")
            counts[zone] += len(codes)
            self.locations.update((sn, place) for sn in codes)
        children = [dict(area, type=3, bluetoothCount=counts[zone]) for zone, area in areas.items()]
        self.tree = [dict(hall, parentId="", type=2, children=children, bluetoothCount=counts["pit1"]),
                     dict(outside, parentId="", type=2, bluetoothCount=counts[outside["nodeId"]])]

        rows, entry_key, zone_key = (("items", "delegate_entry", "zone") if self.version == "tour_script_v1"
                                     else ("beats", "delegate_exhibit_entry_id", "zone_id"))
        assignments = {}
        for row in spec[rows]:
            entry = row.get(entry_key)
            if entry:
                assignments.setdefault(entry, set()).add(row.get(zone_key))
        self.entries = {}
        for entry, zones in assignments.items():
            if len(zones) == 1 and (zone := next(iter(zones))) in areas:
                self.entries[entry] = dict(hall=hall, area=areas[zone])

    def lookup(self, req):
        if req.method != "GET":
            return None
        if req.url.path == "/open/agent/queryExplainAgentInfo/" + self.order:
            return dict(deployId=self.deployment)
        q = req.query_params
        if (self.digital_twin and req.url.path == "/open/explanation/deployment"
                and q.getlist("deployId") == [self.deployment]):
            return dict(deployId=self.deployment, config=dict(name=self.tree[0]["name"], background=""))
        if self.digital_twin and q.getlist("deploymentId") == [self.deployment]:
            if match := re.fullmatch(r"/nav/area/([^/]+)/entry", req.url.path):
                return [dict(entryId=e) for e, place in self.entries.items() if place["area"]["nodeId"] == match[1]]
            if req.url.path == "/nav/node/list" and len(q.getlist("type")) == 1:
                return [node for hall in self.tree for node in (hall, *hall.get("children", []))
                        if str(node["type"]) == q["type"]]
            if req.url.path == "/nav/bluetooth/hall/entry" and len(q.getlist("bluetoothSn")) == 1:
                # No verified exhibit names or important-point flags in the simulated catalog.
                return []
            if req.url.path == "/nav/tree":
                return self.tree
            if req.url.path == "/nav/entry/location" and len(q.getlist("entryId")) == 1:
                return self.entries.get(q["entryId"])
        if (
            req.url.path != "/nav/bluetooth/location"
            or q.getlist("deploymentId") != [self.deployment]
            or len(q.getlist("bluetoothSn")) != 1
            or "beacon" in q
        ):
            return None
        sn = q["bluetoothSn"]
        if self.digital_twin:
            if sn == STRAY_HALL_SN:
                # Injection only. No real or dense layout contains this serial.
                return dict(hall=dict(nodeId="pit2", name="兵马俑二号坑"))
            return self.locations.get(sn)
        if sn not in ("580", "585"):
            return None
        if self.deployment == "pit1":
            if sn == "580":
                return dict(hall=dict(nodeId="pit1", name="兵马俑一号坑"),
                            area=dict(nodeId="east_platform", name="东端高台"))
            outside = dict(nodeId="outside", name="馆外出口")
            return dict(hall=outside, area=outside)
        hall, area = ("pit1", "东端") if sn == "580" else ("outside", "坑外出口")
        name = "兵马俑一号坑" if hall == "pit1" else hall
        return dict(hall=dict(nodeId=hall, name=name), area=dict(nodeId=area, name=area))

    async def _local_order(self, req, path):
        q = req.query_params
        if not self.digital_twin or req.scope["raw_path"] != path.encode():
            return None
        if req.method == "GET":
            if path == "/nls/getMiniMaxLanguageMapping" and not q:
                return [dict(value="zh-CN", label="中文"), dict(value="en-US", label="英语")]
            if q.getlist("orderSn") != [self.order]:
                return None
            if path == "/nls/auth" and set(q) == {"orderSn"}:
                return dict(bluetoothList=self.bluetooth)
            if (path == "/orderAdditional/getSysOrderAdditional" and self.device_sn
                    and set(q) == {"orderSn", "sn"} and q.getlist("sn") == [self.device_sn]):
                return self.preference
        if req.method == "POST" and path == "/orderAdditional/addOrUpdate" and not q and self.device_sn:
            try:
                body = await req.json()
            except ValueError:
                return None
            if (isinstance(body, dict) and body.get("orderSn") == self.order
                    and body.get("deviceSn") == self.device_sn
                    and body.get("additionalType") == self.preference["additionalType"]
                    and isinstance(body.get("content"), (dict, str))):
                self.preference["content"] = body["content"]
                return self.preference
        return None

    async def __call__(self, scope, receive, send):
        req = Request(scope, receive)
        path = req.url.path
        audit = dict(method=req.method, path=path, upstream_status=None, rewritten=False, rewritten_fields=[])
        if self.digital_twin:
            audit.update(catalog_beacon_layout=self.layout, uncalibrated_stress=self.layout == "dense_future")
            sn = req.query_params.get("bluetoothSn", "")
            if path == "/nav/bluetooth/location" and sn.isdecimal() and len(sn) <= 5:
                audit["bluetoothSn"] = sn
        try:
            # Never turn a path supplied by a client into a new origin.
            parts = path.strip("/").lower().split("/")
            if "nls" in parts or "orderadditional" in parts:
                data = await self._local_order(req, path)
                if data is None:
                    audit["blocked"] = True
                    response = Response(status_code=403)
                else:
                    audit["rewritten"] = True
                    if path == "/nls/auth":
                        audit["beacon_count"] = len(self.bluetooth)
                    response = JSONResponse(dict(code=0, data=data))
            elif (
                any(
                    p in {".", "..", "oss", "llm", "vlm", "milvus", "knowledge", "knowledge-base"}
                    for p in parts
                )
                or "\\" in path
                or "%" in path
            ):
                audit["blocked"] = True
                response = Response(status_code=403)
            elif (data := self.lookup(req)) is not None:
                audit.update(rewritten=True, rewritten_fields=["data"] if isinstance(data, list) else list(data),
                             mapping=data)
                if path == "/nav/bluetooth/location":
                    audit["bluetoothSn"] = req.query_params["bluetoothSn"]
                    if self.digital_twin and audit["bluetoothSn"] == STRAY_HALL_SN:
                        audit["injection"] = "stray_hall_beacon"
                    for key in ("major", "minor"):
                        value = req.query_params.get(key, "")
                        if value.isdecimal() and len(value) <= 5:
                            audit[key] = int(value)
                response = JSONResponse(dict(code=0, data=data))
            elif self.digital_twin and path in TWIN_NAV:
                # Unknown/ambiguous IDs cannot fall through to an unrelated upstream deployment.
                audit["unbound"] = True
                response = JSONResponse(dict(code=0, data=None))
            elif self.digital_twin:
                # No unknown request for a simulated deployment may reach the live catalog.
                audit["blocked"] = True
                response = Response(status_code=403)
            else:
                # Pure offline cleanroom catalog: never forward unknown paths to external networks.
                audit["blocked"] = True
                response = Response(status_code=403)
            audit["status"] = response.status_code
        except httpx.HTTPError as exc:
            audit["transport_error"] = type(exc).__name__
            response = Response(status_code=502)
        finally:
            append_json(self.path, audit)
        await response(scope, receive, send)

    def evidence(self):
        evidence = dict(
            catalog_version=self.version,
            script_sha256=self.script_sha,
            proxy_audit_sha256=hashlib.sha256(self.path.read_bytes()).hexdigest(),
        )
        if self.digital_twin:
            hits = sum(row.get("injection") == "stray_hall_beacon" and row.get("status") == 200
                       and row["mapping"]["hall"]["nodeId"] == "pit2"
                       for row in map(json.loads, self.path.read_text().splitlines()))
            evidence.update(beacon_radius_m=self.beacon_radius_m, stray_hall_listed=self.stray_hall_listed,
                            stray_hall_lookup_count=hits,
                            catalog_source="simulated_script_and_map", catalog_beacon_layout=self.layout,
                            uncalibrated_stress=self.layout == "dense_future", catalog_entry_count=len(self.entries))
        return evidence
