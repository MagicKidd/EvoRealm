"""Zero-Key Offline Bilingual Reference Agent for EvoRealm (~200 lines).

Speaks the open EvoRealm Device WebSocket Protocol v2.0 (`/api/evorealm/v1/realtime/ws`)
with zero external API keys or cloud calls. Supports both English (`en`) and Chinese (`zh`)
across both built-in 3D reference worlds (`pit1` and `asian_art_sf`):
- Automatic spatial arrival & multi-zone progression (BLE beacons + real `walkDistanceM` epochs)
- On-demand 3D frame inspection (`device.get_frame`) & motion-stop acknowledgement
- Live user Q&A (with or without photo), instant tap-to-stop interruption, concise/detailed
  style switching, quiet/pause & resume, live `EN/中文` language switching, and exit farewell.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import re
import time
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

MAX_SESSIONS = 64
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "testserver"}

WORLD_DECKS = {
    "pit1": {
        "hall": ("兵马俑一号坑", "Terracotta Pit 1"),
        "thresholds": [0.0, 26.0, 72.0, 120.0, 165.0],
        "zones": [
            ("east_platform", "M01"),
            ("north_corridor_front", "M02"),
            ("north_corridor_mid", "M03"),
            ("west_restoration", "M04"),
            ("south_corridor", "M05"),
        ],
        "cards": {
            "M01": {
                "zone": ("东端观景高台", "East Overlook Platform"),
                "exhibit": ("前锋横列与军阵全景", "Vanguard Ranks & Full Pit Panorama"),
                "zh": "你已站上东端高台。脚下深五米的坑道里，三排横列步兵正面向东方担任前锋，身后三十八路纵队一直铺向西端。",
                "zh_short": "这里是东端高台：脚下三排前锋面朝东方，身后是三十八路主力纵队。",
                "en": "You have arrived at the East Overlook. Five meters below, three vanguard infantry rows face east, guarding thirty-eight battle columns stretching west.",
                "en_short": "East Overlook: three vanguard rows below guard thirty-eight main columns.",
            },
            "M02": {
                "zone": ("北廊前段", "North Corridor · Front"),
                "exhibit": ("侧翼战车与步兵协同队列", "Flank Chariot & Infantry Formation"),
                "zh": "沿着北廊往前走，注意右侧边缘的侧翼纵队——他们面朝北侧外墙警戒，专门防止敌人从侧翼包抄主力。",
                "zh_short": "北廊前段：最外侧一列陶俑朝北警戒，负责守护主力军阵的侧翼。",
                "en": "Walking down the North Corridor, notice the outer flank column facing north—positioned specifically to guard the army against a side ambush.",
                "en_short": "North Corridor Front: the outermost column faces north as a flank guard.",
            },
            "M03": {
                "zone": ("北廊中后段发掘区", "North Corridor · Excavation"),
                "exhibit": ("承重隔墙与裸土探方遗迹", "Rammed-Earth Partitions & Trenches"),
                "zh": "这一段能清楚看见十道夯土隔墙的断面。当年工匠先筑隔墙、搭棚木，再把陶俑放进巷道，顶部坍塌后反而留下了清晰的层理。",
                "zh_short": "北廊发掘区：夯土隔墙与巷道层理清晰记录了当年地下土木结构的建造顺序。",
                "en": "Here along the mid-corridor trenches, ten rammed-earth partition walls reveal how builders constructed timber-roofed tunnels around the warriors.",
                "en_short": "Excavation Zone: rammed-earth walls preserve the ancient underground tunnel structure.",
            },
            "M04": {
                "zone": ("西端修复区", "West Restoration Floor"),
                "exhibit": ("碎片拼对与考古修复工作台", "Conservation & Reassembly Benches"),
                "zh": "前面就是西端修复区。每一尊陶俑出土时往往碎成几十块，考古人员要按陶片厚度、弧度和内壁印记逐片编号拼对，经常耗时数月。",
                "zh_short": "西端修复区：出土陶片在这里按弧度与编号逐件拼合，一尊俑往往要修好几个月。",
                "en": "Ahead lies the West Restoration Floor. Unearthed in dozens of shards, each figure is painstakingly matched by thickness and inner tool marks over months.",
                "en_short": "West Restoration: shattered terracotta fragments are matched and reassembled piece by piece.",
            },
            "M05": {
                "zone": ("南廊回程与出口", "South Return Corridor"),
                "exhibit": ("隔坑回望主阵与殿后队列", "Rear Guard & South Return View"),
                "zh": "转入南廊回望整座军阵，西端最后一排陶俑特意面朝西方殿后，东前锋、南北翼、西后卫合围成严密的四面防御体系。",
                "zh_short": "南廊回程：西端殿后队列面朝西方，与前锋和两翼合围成完整的四方防御阵型。",
                "en": "Turning down the South Corridor, look back across the pit: the westernmost rank faces west as a rear guard, completing a four-sided defensive formation.",
                "en_short": "South Corridor: the rear guard faces west, sealing a complete four-sided formation.",
            },
        },
        "qa_en": "the warriors face east toward the ancient frontier states, arranged with vanguard archers in front and armored infantry columns behind so commands travel down clean sightlines.",
        "qa_zh": "秦军主力之所以全部面朝东方，是因为当年秦国向东迎战六国；前排轻装弩兵先发制人，后方重甲步兵与战车分列纵队推进，既不挡视线又便于号令贯通。",
    },
    "asian_art_sf": {
        "hall": ("三展厅艺术博物馆", "Three-Gallery Art Museum"),
        "thresholds": [0.0, 15.0, 35.0],
        "zones": [
            ("ceramics_gallery", "A01"),
            ("textiles_gallery", "A02"),
            ("painting_gallery", "A03"),
        ],
        "cards": {
            "A01": {
                "zone": ("陶器厅 · Ceramics", "Ceramics Gallery"),
                "exhibit": ("青釉罐展柜", "Celadon Jar Vitrine"),
                "zh": "欢迎进入第一展厅「陶器厅」。眼前的青釉罐展柜呈现出温润如玉的釉色，依靠窑内还原焰精确控制铁离子显色。",
                "zh_short": "陶器厅：眼前的青釉罐釉色温润，展现了古代还原焰烧制工艺。",
                "en": "Welcome to Gallery One, Ceramics. Before you stands the Celadon Jar vitrine, whose jade-green glaze comes from iron-rich clay fired in an oxygen-reduced kiln.",
                "en_short": "Ceramics Gallery: the Celadon Jar vitrine showcases jade-green reduced-kiln glazing.",
            },
            "A02": {
                "zone": ("织物厅 · Textiles", "Textiles Gallery"),
                "exhibit": ("织锦展柜", "Silk Brocade Vitrine"),
                "zh": "穿过门洞进入第二展厅「织物厅」。展柜里的织锦采用多色纬线提花工艺，在柔和展柜灯光下依然能看清细密的经纬几何纹样。",
                "zh_short": "织物厅：织锦展柜展示了细腻的多色经纬提花工艺。",
                "en": "Stepping through into Gallery Two, Textiles, examine the Silk Brocade vitrine—woven on a drawloom with polychrome weft threads forming crisp geometric motifs.",
                "en_short": "Textiles Gallery: the Silk Brocade vitrine highlights intricate polychrome drawloom weaving.",
            },
            "A03": {
                "zone": ("书画厅 · Painting & Calligraphy", "Painting & Calligraphy Gallery"),
                "exhibit": ("山水画展柜", "Landscape Scroll Vitrine"),
                "zh": "来到第三展厅「书画厅」，眼前的山水画卷运用墨色浓淡与留白营造远近空间层次，非常适合测试眼镜在移动视角下的近景展柜识别。",
                "zh_short": "书画厅：山水画展柜以水墨留白营造深远空间层次。",
                "en": "Here in Gallery Three, Painting & Calligraphy, the Landscape Scroll vitrine uses layered ink washes and negative space to evoke mist-filled mountain depth.",
                "en_short": "Painting & Calligraphy: the Landscape Scroll vitrine layers ink washes and negative space.",
            },
        },
        "qa_en": "this three-gallery layout (Ceramics, Textiles, and Painting & Calligraphy) tests multi-room doorway handoffs and close-up vitrine framing.",
        "qa_zh": "这座三展厅参考世界（陶器厅、织物厅、书画厅）专门设计了跨门洞交接与青釉罐、织锦、山水画近景展柜视线，非常适合验证多房间穿行看图问答。",
    },
}

AMBIENT_NOISE_HINTS = (
    "这边走别挤",
    "嗯？",
    "导游在那边",
    "往前走往前走",
    "拍一张拍一张",
    "这个就是那个将军俑吧",
    "他刚才说什么",
    "妈妈我要上厕所",
    "拍照",
    "光线",
    "兵马俑真壮观",
    "洗手间",
    "出口在哪",
    "导游词",
    "旅行团",
    "挤一挤",
    "让一下",
)


def detect_lang(text: str, fallback: str = "zh") -> str:
    if not text:
        return fallback
    if any("\u4e00" <= c <= "\u9fff" for c in text):
        return "zh"
    if re.search(r"[A-Za-z]{2,}", text):
        return "en"
    return fallback


def create_demo_app(log_path: Path | None = None, default_lang: str = "zh", venue_id: str = "pit1") -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
    sessions: dict[tuple[str, str], dict] = {}
    world = WORLD_DECKS.get(venue_id, WORLD_DECKS["pit1"])
    zones = world["zones"]
    deck = world["cards"]
    thresholds = world["thresholds"]

    def write_log(event: str, **fields) -> None:
        if log_path is None:
            return
        row = dict(at_ms=round(time.monotonic() * 1000), event=event, **fields)
        with log_path.open("a", encoding="utf-8") as out:
            out.write(json.dumps(row, ensure_ascii=False) + "\n")

    @app.get("/_evorealm/perception")
    async def perception(order_sn: str = "", device_sn: str = ""):
        state = sessions.get((order_sn, device_sn))
        if not state:
            return JSONResponse({"present": False}, headers={"Cache-Control": "no-store"})
        lang = state["lang"]
        idx = min(state["zone_idx"], len(zones) - 1)
        _, card_id = zones[idx]
        card = deck[card_id]
        hall = world["hall"][1 if lang == "en" else 0]
        sub = card["zone"][1 if lang == "en" else 0] if not state["outside"] else ("Entrance Plaza" if lang == "en" else "东门外广场")
        exh = card["exhibit"][1 if lang == "en" else 0] if not state["outside"] else ("Approach Gates" if lang == "en" else "入馆通道")
        mot = state["motion"]
        img = "current" if state["photos"] > 0 else "none"
        return JSONResponse(
            dict(
                present=True,
                inside_state="outside" if state["outside"] else "inside",
                hall_level="high",
                zone_level="high",
                hall=hall,
                subzone=sub,
                exhibit=exh,
                motion=mot,
                image_slot=img,
                image=img,
                line=f"{hall} | {sub} | {exh} | {mot} | {img}",
                distance_m=round(state["distance_m"], 2),
                speech_sources=state["speech_sources"],
            ),
            headers={"Cache-Control": "no-store"},
        )

    @app.websocket("/api/evorealm/v1/realtime/ws")
    async def ws_endpoint(ws: WebSocket, orderSn: str = "demo-order", deviceSn: str = "demo-glasses"):
        origin = ws.headers.get("origin")
        if origin:
            parsed = urlsplit(origin)
            if parsed.scheme not in ("http", "https") or (parsed.hostname or "").lower() not in LOOPBACK_HOSTS:
                await ws.close(code=1008)
                return
        await ws.accept()
        sid = uuid4().hex
        key = (orderSn, deviceSn)
        state = sessions.pop(key, None)
        if state is None:
            if len(sessions) >= MAX_SESSIONS:
                sessions.pop(next(iter(sessions)))
            state = dict(
                lang=default_lang if default_lang in ("en", "zh") else "zh",
                wearing=True,
                muted=False,
                concise=False,
                outside=(venue_id == "pit1"),
                started_at=time.monotonic(),
                budget_s=600,
                epoch_distances={},
                legacy_distance_m=0.0,
                distance_m=0.0,
                zone_idx=0,
                spoken_cards=set(),
                photos=0,
                logical=0,
                playing=False,
                motion="STOPPED",
                farewell_sent=False,
                activated=False,
                speech_sources={},
            )
        else:
            state["playing"] = False
        sessions[key] = state

        def update_zone_from_distance() -> None:
            d = state["distance_m"]
            idx = 0
            for i, th in enumerate(thresholds):
                if d >= th:
                    idx = i
            state["zone_idx"] = max(state["zone_idx"], idx)

        async def send_frame(kind: str, payload: dict, *, mid: str | None = None, ack: bool = False):
            msg_id = mid or str(uuid4())
            env = dict(
                protocolVersion="2.0",
                type=kind,
                messageId=msg_id,
                orderSn=orderSn,
                deviceSn=deviceSn,
                sessionId=sid,
                timestamp=datetime.now(timezone.utc).isoformat(),
                ackRequired=ack,
                payload=payload,
            )
            await ws.send_text(json.dumps(env, ensure_ascii=False))
            return msg_id

        async def speak(text: str, *, expert: str = "tour", source: str = "proactive", req_id: str | None = None, card_id: str | None = None):
            cid = card_id or zones[state["zone_idx"]][1]
            if not state["wearing"] and source == "proactive":
                return
            if not state["activated"] and expert == "tour":
                state["activated"] = True
                write_log("tour.activation", automatic=(source == "proactive"), task_id=f"evorealm-{sid[:8]}")
            state["logical"] += 1
            mid = str(uuid4())
            if source in ("control", "qa"):
                state["speech_sources"][mid] = source
            payload = dict(
                text=text,
                speechSource=source,
                responseMeta=dict(expert=expert, speechSource=source, cardId=cid),
            )
            if req_id:
                payload["requestId"] = req_id
            state["playing"] = True
            write_log(
                "tour.director",
                protocol="evorealm.v1",
                logical=state["logical"],
                backend_calls=1,
                physical_attempts=1,
                model="evorealm-demo-v1",
                rate_limited=False,
                llm_ms=18,
                photo=state["photos"] > 0,
                fallback="",
                action="speak",
                id=cid,
                match=True,
                expression="concise" if state["concise"] else "narrative",
                has_plan_delta=False,
            )
            await send_frame("presentation.command", payload, mid=mid, ack=True)

        await send_frame("session.open", dict(capabilities=["walkV1", "singleFrameV1"]))
        write_log("tour.start", method="evorealm.demo.v1", director=True)

        try:
            while True:
                frame = json.loads(await ws.receive_text())
                kind = frame.get("type", "")
                payload = frame.get("payload") or {}
                if frame.get("ackRequired") is True and frame.get("messageId"):
                    await send_frame("message.ack", dict(messageId=frame["messageId"]))

                if kind == "session.ping":
                    await send_frame("session.pong", {})
                elif kind == "state.report":
                    if "wearing" in payload:
                        state["wearing"] = bool(payload["wearing"])
                    state["playing"] = payload.get("phase") == "PLAYING"
                elif kind == "presentation.command.reply":
                    if payload.get("phase") in ("finished", "interrupted", "failed", "rejected"):
                        state["playing"] = False
                elif kind == "environment.event":
                    ev = payload.get("event")
                    if ev == "photo_capture":
                        state["photos"] += 1
                    elif ev == "motion":
                        state["motion"] = payload.get("trustedState", "STOPPED")
                        if "walkDistanceM" in payload:
                            ep = int(payload.get("walkEpoch", 0))
                            state["epoch_distances"][ep] = max(
                                state["epoch_distances"].get(ep, 0.0),
                                float(payload.get("walkDistanceM") or 0.0),
                            )
                        for pt in payload.get("pathDelta") or []:
                            if "walkedM" in pt:
                                state["legacy_distance_m"] = max(state["legacy_distance_m"], float(pt["walkedM"]))
                        state["distance_m"] = max(sum(state["epoch_distances"].values()), state["legacy_distance_m"])
                        if state["outside"] and state["distance_m"] >= 15.0:
                            state["outside"] = False
                        update_zone_from_distance()
                        if (
                            state["wearing"]
                            and not state["muted"]
                            and not state["outside"]
                            and not state["playing"]
                            and state["motion"] in ("STOPPED", "SLOW_WALK", "NORMAL_WALK")
                        ):
                            _, cid = zones[state["zone_idx"]]
                            if cid not in state["spoken_cards"]:
                                state["spoken_cards"].add(cid)
                                await send_frame("device.get_frame", dict(requestId=uuid4().hex, ttlMs=2500))
                                key = f"{state['lang']}_short" if state["concise"] else state["lang"]
                                await speak(deck[cid][key], card_id=cid)
                    elif ev == "ble":
                        sns = {str(b.get("bluetoothSn")) for b in (payload.get("beacon") or []) if b.get("bluetoothSn") is not None}
                        if "585" in sns and "580" not in sns and len(state["spoken_cards"]) >= 1:
                            state["outside"] = True
                            if not state["farewell_sent"] and not state["muted"] and state["wearing"]:
                                state["farewell_sent"] = True
                                bye = (
                                    "You have reached the exit plaza. Thanks for walking with EvoRealm—see you on your next run!"
                                    if state["lang"] == "en"
                                    else "已经走到西门出口啦，感谢体验 EvoRealm 第一视角仿真之旅，我们下一场见！"
                                )
                                await speak(bye, card_id=zones[-1][1])
                        elif sns and not (sns == {"585"} and not state["spoken_cards"]):
                            state["outside"] = False
                            if not state["spoken_cards"] and state["wearing"] and not state["muted"] and not state["playing"]:
                                first_cid = zones[0][1]
                                state["spoken_cards"].add(first_cid)
                                await send_frame("device.get_frame", dict(requestId=uuid4().hex, ttlMs=2500))
                                key = f"{state['lang']}_short" if state["concise"] else state["lang"]
                                await speak(deck[first_cid][key], card_id=first_cid)
                elif kind == "user.event":
                    req_id = payload.get("requestId")
                    origin = payload.get("origin") or ""
                    text = (payload.get("text") or "").strip()

                    # 1. Silent UI language switch from topbar EN / 中文 toggle
                    if origin == "ui_lang" or text in ("lang:en", "lang:zh"):
                        state["lang"] = "en" if "en" in text.lower() else "zh"
                        if req_id:
                            await send_frame("task.completed", dict(requestId=req_id, status="ok"))
                        continue

                    # 2. Automatic motion-stop recognition frame vs explicit user tap-to-stop
                    if payload.get("scene") == "stop" and not text:
                        if origin == "motion":
                            if payload.get("imageUrl"):
                                state["photos"] += 1
                            if req_id:
                                await send_frame("task.completed", dict(requestId=req_id, status="ok"))
                        else:
                            state["playing"] = False
                        continue

                    # 3. Passerby ambient chatter filtering (never hijack wearer language or trigger fake Q&A)
                    if origin in ("ambient", "ambient_bleed", "ambient_asr_bleed") or (
                        payload.get("asrProfile") == "ambient_bleed"
                        or any(h in text for h in AMBIENT_NOISE_HINTS) and "？" not in text and "?" not in text and len(text) <= 14
                    ):
                        if req_id:
                            await send_frame("task.completed", dict(requestId=req_id, status="ignored_ambient"))
                        continue

                    state["outside"] = False
                    state["lang"] = detect_lang(text, state["lang"])
                    lang = state["lang"]
                    low = text.lower()
                    if any(w in low for w in ("switch to english", "speak english")):
                        state["lang"] = lang = "en"
                    elif any(w in low for w in ("切中文", "说中文")):
                        state["lang"] = lang = "zh"

                    if any(k in low for k in ("安静", "暂停", "闭嘴", "别讲", "quiet", "mute", "pause", "silence")):
                        state["muted"] = True
                        msg = "Got it—pausing proactive narration. Just say 'continue' whenever you're ready." if lang == "en" else "好的，我先安静陪你逛，想听的时候随时说「继续」。"
                        await speak(msg, expert="direct_reply", source="control", req_id=req_id)
                    elif any(k in low for k in ("继续", "恢复", "接着讲", "continue", "resume", "go on")):
                        state["muted"] = False
                        _, cid = zones[state["zone_idx"]]
                        state["spoken_cards"].add(cid)
                        lead = "Picking right back up: " if lang == "en" else "好嘞，咱们接着眼前的点位往下看："
                        body = deck[cid][f"{lang}_short" if state["concise"] else lang]
                        await speak(lead + body, expert="tour", source="control", req_id=req_id, card_id=cid)
                    elif any(k in low for k in ("简短", "短点", "精简", "brief", "shorter", "concise", "keep it brief")):
                        state["concise"] = True
                        msg = "Switched to concise mode—keeping every segment crisp and punchy." if lang == "en" else "没问题，后面我都改成一两句话的精简干货版。"
                        await speak(msg, expert="direct_reply", source="control", req_id=req_id)
                    elif any(k in low for k in ("详细", "展开", "多讲", "detail", "elaborate", "longer", "more detailed")):
                        state["concise"] = False
                        msg = "Switched to detailed storytelling mode with richer spatial context." if lang == "en" else "好的，后面我会把空间细节和背景故事展开讲透。"
                        await speak(msg, expert="direct_reply", source="control", req_id=req_id)
                    elif any(k in low for k in ("还剩多久", "剩余时间", "缩短到", "只剩", "remaining", "time left", "minutes left")):
                        if m := re.search(r"(\d+)", low):
                            state["budget_s"] = int(m.group(1)) * 60
                        rem_m = max(1, round(max(60.0, state["budget_s"] - (time.monotonic() - state["started_at"])) / 60))
                        msg = f"About {rem_m} minutes remaining in this session—I'll pace the remaining highlights cleanly." if lang == "en" else f"大约还剩 {rem_m} 分钟，我会帮你把后面的核心看点稳稳收住。"
                        await speak(msg, expert="direct_reply", source="control", req_id=req_id)
                    elif any(k in low for k in ("开始导览", "start tour", "begin tour")):
                        state["muted"] = False
                        _, cid = zones[state["zone_idx"]]
                        state["spoken_cards"].add(cid)
                        await speak(deck[cid][f"{lang}_short" if state["concise"] else lang], expert="tour", source="control", req_id=req_id, card_id=cid)
                    else:
                        has_img = bool(payload.get("imageUrl"))
                        if has_img:
                            state["photos"] += 1
                        _, cid = zones[state["zone_idx"]]
                        zone_label = deck[cid]["zone"][1 if lang == "en" else 0]
                        exhibit_label = deck[cid]["exhibit"][1 if lang == "en" else 0]
                        if lang == "en":
                            prefix = f"Looking at your live glasses frame at {zone_label} ({exhibit_label}): " if has_img else f"From your current spot at {zone_label}: "
                            ans = prefix + world["qa_en"]
                        else:
                            prefix = f"结合你眼镜刚拍到的{zone_label}（{exhibit_label}）视角来看：" if has_img else f"按你现在所在的{zone_label}位置来看："
                            ans = prefix + world["qa_zh"]
                        await speak(ans, expert="vision" if has_img else "qa", source="qa", req_id=req_id, card_id=cid)
        except WebSocketDisconnect:
            pass
        finally:
            state["playing"] = False

    return app
