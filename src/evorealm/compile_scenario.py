"""Local only. No language model, network, or Studio process required."""
import argparse
from collections import Counter
import json
from pathlib import Path
import platform
import sys

import pydantic

from . import cases, scenario
from .photo_pack import PhotoPackError, load_photo_pack
from .scenario import Problem


def ready_packs(root):
    directory = root / "photo_packs"
    if directory.is_symlink() or not directory.is_dir():
        return []
    packs = []
    for path in sorted(directory.iterdir()):
        if path.is_symlink() or not path.is_dir():
            continue
        try:
            pack = load_photo_pack(directory, path.name, {"pit1": scenario.PIT / "venue.json"}, "pit1")
        except (PhotoPackError, OSError):
            continue
        zones = {}
        for photo in pack.photos:
            zones.setdefault(photo["zone_id"], Counter()).update(set(photo["tags"]))
        packs.append(dict(pack_id=pack.pack_id, count=len(pack.photos), consent=pack.consent, tags_by_zone=zones))
    return packs


def describe():
    from .studio.live_real import AMBIENT_FRAGMENTS

    schema = scenario.Intent.model_json_schema()
    labels = dict(low="人少", normal="常规人流", peak="高峰人流",
                  wall="前排人墙堵停", rail="挤到栏杆前看展")
    return dict(
        ok=True, schema=schema, points=scenario.POINTS, kinds=scenario.KINDS,
        defaults=dict(lighting="normal", via="auto", pace="normal", resume_wait_s=23),
        twin_defaults=dict(scenario.TwinOptions().model_dump(), auto_capture=False),
        twin_when_examples=[dict(on_get_frame=1, offset_ms=300), dict(after_speech_s=25),
                            dict(on_speech_end=1, offset_s=2), dict(tour_remaining_window_s=[12, 15])],
        schema_sha256=cases.digest(schema), points_sha256=cases.digest(scenario.POINTS),
        python=platform.python_version(), pydantic=pydantic.__version__, node_min="22.12.0",
        ambient_fragments=AMBIENT_FRAGMENTS,
        crowd_levels={k: dict(density=v, label=labels[k]) for k, v in scenario.DENSITY.items()},
        event_notes=dict(
            user_question="按原话提问，可附同秒照片",
            user_command="安静、继续讲或继续导览，支持改时长和详略，如缩短到3分钟、我只剩3分钟了、后面讲详细点",
            photo_capture="定时拍照，指定标签时需同区实拍素材", remaining_time="询问剩余时间",
            user_stop_tap="轻触镜腿，仅打断当前播报，不结束整场导览",
            network_disconnect="模拟断网，持续时间到后请求复网", unworn="暂时摘镜再戴回",
            wear_toggle="wearing 为 false 时摘镜，true 时重戴",
            gps_stale_replay="重放 20 分钟前的室外定位",
            camera_fault="用 v1_faults 替换相机故障，空对象清除相机故障",
            stray_hall_beacon="下一扫描窗注入一次模拟二号坑信标 6590",
            background="暂时切到后台再返回", ambient_bleed="用 fragment_id 注入路人串音",
            turn_head="转头并保持，when 为转到位的时刻", crowd_shuffle="停留时改变人群密度或模拟人墙、挤到栏杆前"),
        paces_mps={k: v/1000 for k, v in scenario.SPEED.items()},
        compass_deg={"0": "东", "90": "南", "180": "西", "270": "北"},
        rules=["首站不填 via 或 pace。东门入场首站为 east，就地戴镜可选馆内站，如 east、column 或 repair。",
               "demo / custom_ws 均默认启用 glasses_v1_digital_twin。entry_mode 决定是否从东门走入，approach_from_east 可省略。",
               "一号坑默认信标 580 和 585。v1_faults.dense_beacons=true 启用多区压测布局，北廊共享信标只定位到厅。",
               "默认无口令开场，guide_minutes 可为 null，填分钟数仅约束观测时长。关闭 commandless_start 后必须指定分钟数。",
               "默认按路线行进。原地等开团请填 env.wait_for_activation=true。短程可定长观察。要求等全场结束时填 env.wait_for_end=true。",
               "可按半秒设置 hold_s、at_s、站点 offset_s。南北廊 offset_m 以原点向东为正，精度 0.001 米。",
               "非首站 gaze_offset_deg 取 -90 到 90 的整数，顺时针为正，作用于走到该站的行进段。",
               "动态 when 见 twin_when_examples。次数从 1 起算，剩余窗口是当前导览段的秒数。触发与否看运行回执。",
               "动态事件不能指定实拍标签、预排转头、人群或暂停续讲配对。定时 gps_stale_replay 断网时等复连。",
               "安静后要有恢复口令，最小总时长须在导览秒数上加暂停秒数。",
               "选填的 photo_tag 和 asr_profile 可省略或传 null。lighting 可省略，不能传 null。",
               "photo_size 支持 480×270、720×720，乘号也可写成小写 x。"],
        photo_packs=ready_packs(cases.ROOT))


def unique(pairs):
    if len(pairs) != len(dict(pairs)):
        raise Problem("E_SCHEMA", "JSON 键重复")
    return dict(pairs)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="evorealm compile", description=__doc__)
    commands = parser.add_subparsers(required=True, dest="command")
    for name, flag in (("describe", "venue"), ("check", "input"), ("publish", "input"), ("verify", "case")):
        cmd = commands.add_parser(name)
        cmd.add_argument("--"+flag, required=True)
        cmd.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    if args.command == "describe":
        if args.venue != "pit1":
            raise Problem("E_UNSUPPORTED", "仅支持 pit1")
        return describe()
    if args.command == "verify":
        return dict(ok=True, **cases.read_case(cases.ROOT, args.case))
    if args.input == "-":
        data = sys.stdin.buffer.read(65537)
    else:
        with Path(args.input).open("rb") as f:
            data = f.read(65537)
    if len(data) > 65536:
        raise Problem("E_SCHEMA", "单意图上限 64 KiB")
    raw = json.loads(data.decode(), object_pairs_hook=unique)
    result = cases.compile_case(raw)
    if args.command == "publish":
        cases.publish(result)
        key, route = result["case_sha256"], result["route"]
        return dict(ok=True, case_sha256=key, route_id=route["route_id"],
                    planned_route_sha256=result["case_manifest"]["route"]["planned_route_sha256"],
                    duration_s=route["duration_s"], waypoints=len(route["waypoints"]), event_count=len(route["events"]),
                    warnings=result["warnings"], files=[f"logs/evorealm-studio/sim_cases/{key}/{name}.json"
                                                       for name in ("route", "case_manifest")])
    return result


def run(argv=None):
    try:
        response = main(argv)
    except Problem as exc:
        response = exc.data
    except (ValueError, RecursionError):
        response = Problem("E_SCHEMA", "JSON 或字段无效").data
    except OSError:
        response = Problem("E_IO", "文件读取或发布失败").data
    sys.stdout.buffer.write(cases.canonical(response)+b"\n")
    sys.stdout.buffer.flush()
    return {"E_SCHEMA": 2, "E_UNSUPPORTED": 2, "E_BUDGET": 3, "E_NO_PATH": 3,
            "E_CONFLICT": 3, "E_RUNTIME": 4, "E_ASSET": 4, "E_IO": 5}.get(response.get("code"), 0)


if __name__ == "__main__":
    sys.exit(run())
