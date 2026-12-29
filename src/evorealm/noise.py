"""Deterministic device-side beacon scans, before any cloud location logic."""

from collections import defaultdict, deque
from math import hypot, log10, sqrt
from random import Random

from .motion_mirror import derived_seed


DENSE_RANGE_M = 85
GATE_FRINGE_M = 6
CROSS_GAIN_DB = 7
CROSS_BLOCKING = .45


def ble_stats(windows):
    """All windows count for mixing. Empty windows break both error streaks."""
    mixed = hits = nonempty = cross = wrong = longest_cross = longest_wrong = 0
    for w in windows:
        mixed += w["cross_pit"]
        cross = cross + 1 if w["cross_pit"] else 0
        hit = w["nearest_hit"]
        nonempty += hit is not None
        hits += hit is True
        wrong = wrong + 1 if hit is False else 0
        longest_cross = max(longest_cross, cross)
        longest_wrong = max(longest_wrong, wrong)
    return dict(total_windows=len(windows), nonempty_windows=nonempty, cross_pit_windows=mixed,
                cross_pit_rate=mixed / len(windows) if windows else None,
                nearest_hit_rate=hits / nonempty if nonempty else None,
                max_cross_pit_streak=longest_cross, max_non_nearest_streak=longest_wrong)


class Scanner:
    LEVELS = {"strong": (6, 0), "standard": (0, 0), "weak": (-8, .15), "poor": (-16, .38)}

    def set_signal_level(self, level):
        if level not in self.LEVELS:
            raise ValueError("ble")
        if getattr(self, "level", None) != level:
            self.history.clear()
            delta = self.LEVELS[level][0] - getattr(self, "rssi_offset_db", 0)
            for sn in self.filtered_rssi:
                self.filtered_rssi[sn] += delta
        self.level = level
        self.rssi_offset_db, self.extra_dropout = self.LEVELS[level]

    def __init__(self, beacons, condition, *, pit_rect=None):
        self.config = condition.ble
        self.seed = condition.seed
        self.pit_rect = pit_rect
        self.gates = {b.sn for b in beacons} == {"580", "585"} and any(
            b.zone_id == "outside" for b in beacons
        )
        self.west_exit = any(b.zone_id == "outside" and b.x_m < 8 for b in beacons) and (
            pit_rect is None or pit_rect[0] > 8
        )
        dead = round(len(beacons) * self.config.dead_beacon_ratio)
        self.dead = set(
            Random(derived_seed(self.seed, "ble", "dead")).sample(sorted(b.sn for b in beacons), dead)
        )
        self.installed = {b.sn: b for b in beacons}
        self.beacons = [b for b in beacons if b.sn not in self.dead]
        self.shadow = {}
        self.filtered_rssi = {}
        self.history = defaultdict(deque)
        self.set_signal_level("standard")
        self.burst = self.locked = None
        self.until = 0
        self.last_scan = None
        self.random = Random(condition.seed + 1)
        self.last = None
        self.seq = 0

    def rf_metadata(self):
        layout = self.config.beacon_layout
        model = dict(calibrated=False, physical_rf=self.config.physical_rf)
        if self.config.physical_rf:
            model.update(range_m=max((b.radius_m for b in self.installed.values()), default=0) + GATE_FRINGE_M
                         if self.gates else DENSE_RANGE_M, gate_fringe_m=GATE_FRINGE_M,
                         cross_pit_gain_db=CROSS_GAIN_DB, crowd_blocking_factor=CROSS_BLOCKING)
        return dict(beacon_layout=layout, uncalibrated_stress=layout == "dense_future", rf_model=model)

    def window(self, sample_t_s, p, attach, payload, drift):
        """Read back the device sample after fault injection, without changing its order."""
        x, y = p["x_m"], p["y_m"]
        nearest = min(self.installed.values(), key=lambda b: hypot(x-b.x_m, y-b.y_m), default=None)
        radios = payload["beacon"]
        ids = [b["bluetoothSn"] for b in radios]
        faults = [name for sn, name in (("6590", "stray_hall_beacon"), ("65535", "unbound_first")) if sn in ids]
        layout = self.config.beacon_layout
        return dict(scan_seq=payload.get("scanSeq", self.seq), sample_t_s=sample_t_s,
                    sample_elapsed_ms=payload.get("sampleElapsedMs"), attach=bool(attach), x_m=x, y_m=y,
                    yaw_deg=p["yaw_deg"], crowd_density=p["crowd_density"], note=p.get("note", ""),
                    facing=p.get("facing", ""), seed=self.seed, beacon_layout=layout, ble_level=self.level,
                    uncalibrated_stress=layout == "dense_future", injected_faults=faults,
                    top3=[dict(sn=b["bluetoothSn"], distance_m=b.get("distance")) for b in radios[:3]],
                    beacon_count=len(radios), drift=drift, nearest_sn=nearest.sn if nearest else None,
                    nearest_hit=(ids[0] == nearest.sn) if ids and nearest else None,
                    cross_pit=any(self._across(x, y, self.installed[sn]) for sn in ids if sn in self.installed))

    def _average(self, sn, t, rssi):
        samples = self.history[sn]
        while samples and samples[0][0] <= t - self.config.filter_s:
            samples.popleft()
        if rssi is not None:
            samples.append((t, rssi))
        if not samples:
            return None
        values = sorted(v for _, v in samples)
        if len(values) > 2:
            trim = len(values) // 10 + 1
            values = values[trim:-trim]
        return sum(values) / len(values)

    def _across(self, x, y, beacon):
        if not self.pit_rect:
            return False
        left, top, right, bottom = self.pit_rect

        # A ray must cross both opposite edges inside the pit, not run beside a wall.
        def crosses(a, b, c, d, low, high, near, far):
            if min(a, b) > low or max(a, b) < high:
                return False
            return all(near < c + (d - c) * (edge - a) / (b - a) < far for edge in (low, high))

        return crosses(x, beacon.x_m, y, beacon.y_m, left, right, top, bottom) or crosses(
            y, beacon.y_m, x, beacon.x_m, top, bottom, left, right
        )

    def _outside(self, x, y):
        if self.west_exit:
            return x < 0 or (x <= 8 and 30 <= y <= 42)
        return x >= 252

    def _radio(self, t, pos, attach):
        """Synthetic dBm budget, not venue calibration. Filter in RSSI space before ranging."""
        x, y = pos["x_m"], pos["y_m"]
        paths = [(hypot(x - b.x_m, y - b.y_m), b) for b in self.beacons]
        paths.sort(key=lambda pair: pair[0])
        # A doorway receiver has a finite service area even in a positive fading burst.
        outside = self._outside(x, y)
        east_plaza = self.west_exit and x > 261
        west_plaza = self.west_exit and x < 0
        limits = {}
        for _, b in paths:
            if west_plaza:
                limits[b.sn] = b.radius_m + GATE_FRINGE_M if b.zone_id == "outside" else 0
            elif east_plaza or (b.zone_id == "outside" and not outside):
                limits[b.sn] = b.radius_m
            else:
                limits[b.sn] = b.radius_m + GATE_FRINGE_M if self.gates else DENSE_RANGE_M
        eligible = [(d, b) for d, b in paths if d <= limits[b.sn]]
        if t >= self.until:
            self.burst = self.locked = None
            if not attach and eligible:
                rng = Random(derived_seed(self.seed, "ble-burst", str(t)))
                if rng.random() < self.config.blackout_probability:
                    self.burst = "blackout"
                elif rng.random() < self.config.lockon_probability:
                    candidates = [b for d, b in eligible if b.zone_id != eligible[0][1].zone_id]
                    if candidates:
                        self.burst = "lockon"
                        self.locked = rng.choice(candidates[:3]).sn
                if self.burst:
                    self.until = t + rng.randint(10, 40)
        density = 1 if "crowd_wall" in (pos.get("note"), pos.get("facing")) else pos["crowd_density"]
        rho = 0.91 ** (t - self.last_scan) if self.last_scan is not None else 0
        self.last_scan = t
        visible = []
        self.filtered_rssi.clear()
        spike = Random(derived_seed(self.seed, "ble-drift", str(t)))
        others = [b.sn for d, b in eligible if b.zone_id != eligible[0][1].zone_id]
        invert = None
        if others and not attach and not self.burst and spike.random() < self.config.drift_probability:
            invert = spike.choice(others[:3])
        for distance, b in paths:
            rng = Random(derived_seed(self.seed, "ble-" + b.sn, str(t)))
            shadow = rho * self.shadow.get(b.sn, 0) + sqrt(1 - rho * rho) * rng.gauss(0, 4)
            self.shadow[b.sn] = shadow
            # -59 dBm at 1 m, path-loss exponent 2.1. Crowds shield local rays
            # more than the unobstructed part of a path crossing the open pit.
            across = self._across(x, y, b)
            blocking = min(1, (density / 0.8) ** 2) * rng.uniform(10, 25)
            rssi = -59 - 21 * log10(max(0.8, distance)) + shadow + rng.uniform(-4, 4)
            rssi += CROSS_GAIN_DB - CROSS_BLOCKING * blocking if across else -blocking
            if east_plaza:
                rssi -= 22
            elif (self.gates or self.pit_rect or self.west_exit) and outside != (b.zone_id == "outside"):
                rssi -= 18 if outside else 32
            if invert:
                rssi += 15 if b.sn == invert else -10
            if self.burst == "lockon":
                rssi += 23 if b.sn == self.locked else -17
            rssi += self.rssi_offset_db
            missed = rng.random() < self.config.dropout_probability
            if self.extra_dropout:
                missed = missed or rng.random() < self.extra_dropout
            if (
                self.burst == "blackout"
                or distance > limits[b.sn]
                or rssi < -96
                or (not attach and missed)
            ):
                rssi = None
            # Never let a prior fix survive a wall or a jump beyond the service area.
            if self.west_exit and (distance > limits[b.sn] or (b.zone_id == "outside" and not outside)):
                self.history.pop(b.sn, None)
                continue
            average = self._average(b.sn, t, rssi)
            if average is not None and self.burst != "blackout":
                self.filtered_rssi[b.sn] = average
                visible.append((10 ** ((-59 - average) / 21), b))
        visible.sort(key=lambda pair: pair[0])
        drift = bool(visible and visible[0][1].zone_id != paths[0][1].zone_id)
        return visible, drift

    def scan(self, t, pos, *, attach=False):
        if not attach and t % self.config.scan_interval_s:
            return None, False
        if self.config.physical_rf:
            visible, drift = self._radio(t, pos, attach)
        else:
            visible, drift = self._legacy(t, pos, attach)
        precise = self.config.float_distance_dedup
        signature = tuple((b.sn, max(d, 0.1) if precise else int(d + 0.5)) for d, b in visible[:3])
        if (
            not self.config.scan_seq_enabled
            and not attach
            and self.last
            and signature == self.last[0]
            and t - self.last[1] < 30
        ):
            return None, False
        self.seq += 1
        self.last = signature, t
        payload = dict(
            event="ble",
            source="glasses",
            beacon=[
                dict(
                    bluetoothSn=b.sn,
                    major=1,
                    minor=int(b.sn),
                    distance=max(d, 0.1) if precise else round(max(d, 0.1), 2),
                )
                for d, b in visible[:3]
            ],
        )
        if self.config.scan_seq_enabled:
            payload.update(scanSeq=self.seq, sampleElapsedMs=(t + 1) * 1000)
        return payload, drift

    def _legacy(self, t, pos, attach):
        visible = []
        neighbors = []
        outside = self._outside(pos["x_m"], pos["y_m"])
        for b in self.beacons:
            distance = hypot(pos["x_m"] - b.x_m, pos["y_m"] - b.y_m)
            radius = b.radius_m
            if self.west_exit and b.zone_id == "outside":
                if not outside:
                    continue  # exclude from drift candidates as well
                # Cover the whole 8 x 12 m lobby, retaining the open-door tail on the plaza.
                radius = radius + 6 if pos["x_m"] < 0 else max(radius, 8)
            if self.west_exit and pos["x_m"] < 0 and b.zone_id != "outside":
                continue
            if self.west_exit and pos["x_m"] > 261 and distance > radius:
                continue  # no cross-wall promotion from the drift pool
            if distance <= radius:
                # Attach supplies the initial fix. Each subsequent scan samples
                # every in-range beacon independently, never reusing a miss.
                if not attach and self.random.random() < self.config.dropout_probability:
                    continue
                visible.append((distance, b))
            if distance <= 18:
                neighbors.append((distance, b))
        visible.sort(key=lambda pair: pair[0])
        drift = False
        if visible and not attach and self.random.random() < self.config.drift_probability:
            near_distance, near = visible[0]
            other = min(
                (pair for pair in neighbors if pair[1].zone_id != near.zone_id),
                key=lambda pair: pair[0],
                default=None,
            )
            if other:
                # Brief RSSI inversion: attenuate the local signal and promote
                # only a physical neighbour. Both cloud consumers use row zero.
                apparent = max(1.5, near_distance - self.random.uniform(0.5, 2.0))
                visible = [(max(d, apparent + 0.5), b) for d, b in visible if b != other[1]]
                visible.insert(0, (apparent, other[1]))
                drift = True
        return visible, drift
