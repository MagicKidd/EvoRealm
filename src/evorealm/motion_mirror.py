"""25 Hz synthetic wearable IMU and 4-state gait detector.

Gait amplitudes, cadence-vs-speed curves, head-turn masking, and noise parameters
are deterministic digital-twin simulation models for reproducible evaluation.
"""

from collections import Counter
from hashlib import sha256
from math import cos, hypot, radians, sin, sqrt, tau
from random import Random

STATES = ("STOPPED", "SLOW_WALK", "NORMAL_WALK", "FAST_WALK")
STOP, SLOW, NORMAL, FAST = range(4)
DT_MS = 40
PUBLISH_CONFIRM_BY_STATE = (1000, 2000, 3500, 4500)
STOP_FAST_CONFIRM_MS = 1000
UNIFIED_PUBLISH_WINDOW_MS = 2000
CADENCE_WINDOW_MS = 1500
CADENCE_MIN_INTERVAL_MS = 200
CADENCE_PEAK_RANGE = {SLOW: (1.30, 6), NORMAL: (2, 15), FAST: (3.50, 30)}
CADENCE_QUIET_MS = {SLOW: 900, NORMAL: 850, FAST: 650}
HEAD_GYRO = 1.50


class PreciseCaptureStability:
    MAX_GYRO, MAX_ACCEL = 0.15, 0.35
    STABLE_DURATION_MS, MAX_SAMPLE_AGE_MS = 600, 200

    def __init__(self):
        self.accel_ms = self.gyro_ms = None
        self.accel_since = self.gyro_since = None

    def _since(self, ms, previous, since, quiet):
        if not quiet:
            return None
        if since is None or previous is None or ms - previous > self.MAX_SAMPLE_AGE_MS:
            return ms
        return since

    def update(self, ms, accel=None, gyro=None):
        # A fresh sample on one channel cannot renew the other channel.
        if accel is not None:
            self.accel_since = self._since(ms, self.accel_ms, self.accel_since, accel <= self.MAX_ACCEL)
            self.accel_ms = ms
        if gyro is not None:
            self.gyro_since = self._since(ms, self.gyro_ms, self.gyro_since, gyro <= self.MAX_GYRO)
            self.gyro_ms = ms

    def stable(self, ms):
        return (
            self.accel_since is not None
            and self.gyro_since is not None
            and 0 <= ms - self.accel_ms <= self.MAX_SAMPLE_AGE_MS
            and 0 <= ms - self.gyro_ms <= self.MAX_SAMPLE_AGE_MS
            and ms - max(self.accel_since, self.gyro_since) >= self.STABLE_DURATION_MS
        )


def _stats(samples):
    # MotionFeatures clamps acceleration only for RMS, never for peak picking.
    n = len(samples)
    rms = sqrt(sum(s[1] for s in samples) / n)
    gyro = sqrt(sum(s[2] for s in samples) / n)
    active = sum(s[1] > 0.25 for s in samples) / n
    masked = gyro >= HEAD_GYRO * 0.8 and gyro / max(0.1, rms) >= 0.6
    return rms, gyro, active, masked


def _peaks(samples, state):
    low, high = CADENCE_PEAK_RANGE[state]
    peaks = []
    for i in range(1, len(samples) - 1):
        value = samples[i][0]
        if (
            low <= value <= high
            and samples[i - 1][0] < value > samples[i + 1][0]
            and (not peaks or (i - peaks[-1]) * DT_MS >= CADENCE_MIN_INTERVAL_MS)
        ):
            peaks.append(i)
    return peaks


def _frequency(samples, state):
    peaks = _peaks(samples, state)
    if len(peaks) < 2:
        return 0.0
    return 1000 * (len(peaks) - 1) / ((peaks[-1] - peaks[0]) * DT_MS)


def _angle(delta):
    return (delta + 180) % 360 - 180


def derived_seed(seed, route_id, condition_id):
    return sha256(f"{seed}:{route_id}:{condition_id}".encode()).hexdigest()


class RhythmGate:
    """Virtual seconds. Keep the 100 ms retry and 1.5 s cancellation distinct from IMU stability."""

    def __init__(self):
        self.cancels = 0
        self.blocked_until = self.cooldown = 0
        self.last_touch = 0
        self.retry = self.moving_since = None
        self.previous = None
        self.evidence = False
        self.moved = True

    def _touch(self, now):
        if (
            self.blocked_until
            and now >= self.blocked_until
            or (not self.blocked_until and now - self.last_touch >= 75)
        ):
            self.cancels = self.blocked_until = 0
        self.last_touch = now

    def cancel(self, now):
        self._touch(now)
        self.retry = None
        self.cooldown = now + 3
        self.cancels += 1
        if self.cancels >= 5:
            self.blocked_until = now + 180

    def engaged(self, now):
        self._touch(now)
        self.cancels = self.blocked_until = 0

    def completed(self, now):
        self._touch(now)
        self.retry = now + 0.1

    def movement_cancelled(self, now, device):
        if device["trusted_state"] in ("NORMAL_WALK", "FAST_WALK"):
            if "moving_since_s" in device:
                self.moving_since = device["moving_since_s"]
            elif self.moving_since is None:
                self.moving_since = now
            return now - self.moving_since >= 1.5
        self.moving_since = None
        return device["trusted_state"] == "SLOW_WALK" and device["suspected_slow_moving"]

    def trigger(self, now, device, *, available, stable_ready=False):
        """Return capture time, including a subsecond retry within this trace tick."""
        state = device["trusted_state"]
        edge = self.previous not in (None, "STOPPED") or self.evidence
        self.previous, self.evidence = state, device["movement_evidence"]
        retry, self.retry = self.retry, None
        if state != "STOPPED" or self.evidence:
            self.moved = True
            return None
        if not available or not self.moved:
            return None
        when = retry if retry is not None else now if edge or stable_ready else None
        if when is None:
            return None
        when = max(now, when, device.get("stop_ready_s") or 0)
        self._touch(when)
        if when >= max(self.blocked_until, self.cooldown):
            self.moved = False
            return when
        return None


class StopCamera:
    """Compatibility only for v2 frame packs with precomputed stop candidates."""

    def __init__(self):
        self.previous = None
        self.deadline = None
        self.last = -3

    def due(self, t, sensor, device):
        state = device["trusted_state"]
        if state != "STOPPED":
            self.deadline = None
        elif self.previous not in (None, "STOPPED"):
            self.deadline = t + 3
        self.previous = state
        if (
            self.deadline is not None
            and t <= self.deadline
            and sensor["capture_stable"]
            and t - self.last >= 3
        ):
            self.deadline = None
            self.last = t
            return True
        return False


class MotionMirror:
    """One instance per device. Only the IMU synthesizer sees speed, never the classifier."""

    def __init__(self, seed: int):
        self.rng = Random(seed)
        self.phase = 0.0
        self.sway = (0.0, 0.0, 0.0)
        self.previous = self.truth = self.transition = self.movement_edge = None
        self.state = STOP
        self.moving_since_s = self.stop_ready_s = None
        self.samples = []
        self.capture = PreciseCaptureStability()
        self.pending = self.grace = self.stop_since = self.up_since = None
        self.votes = Counter()
        self.head = "idle"
        self.stable_yaw = self.trigger = self.slow_since = None
        self.evidence = False
        self.score = self.quiet = 0

    def _synthesize(self, p):
        # Vertical impact + second harmonic, fore/aft oscillation and lateral
        # sway over a two-step stride. Maintain phase across speed changes.
        speed = p["true_speed_mps"]
        noise = self.rng.gauss
        stride = min(3.35, 1.15 + speed * 1.15)
        if speed > 0:
            self.phase = (self.phase + tau * stride * 0.04 * noise(1, 0.025)) % (2 * tau)
        a = (0.63 + 1.47 * min(speed, 2.3)) * noise(1, 0.06) if speed > 0 else 0.0
        prev = self.previous or p
        yaw_rate = radians(_angle(p["yaw_deg"] - prev["yaw_deg"])) / 0.04
        pitch_rate = radians(p["pitch_deg"] - prev["pitch_deg"]) / 0.04
        self.previous = p
        # Rotational acceleration at a 9 cm lever arm. A discontinuous route
        # can produce a spike; it is retained as a sensor artifact.
        u = self.phase
        density = p["crowd_density"]
        if speed == 0:
            # 40 ms AR(1), ~0.5 s correlation time. Stationary per-axis SD
            # 0.035–0.08 m/s². At peak density expect one nudge per 25 s.
            rho = 0.92
            sigma = (0.035 + 0.045 * density) * sqrt(1 - rho**2)
            self.sway = tuple(rho * v + noise(0, sigma) for v in self.sway)
            x, y, z = self.sway
            if self.rng.random() < density**2 * 0.04 / 25:
                y += 0.6
        else:
            self.sway = (0.0, 0.0, 0.0)
            sigma = 0.045 + 0.048 * density
            x, y, z = (noise(0, sigma) for _ in range(3))
        accel = (
            0.52 * a * sin(u) - 0.09 * yaw_rate**2 + x,
            0.34 * a * sin(0.5 * u) + y,
            a * (cos(u) + 0.45 * cos(2 * u)) + z,
        )
        gyro = (
            pitch_rate + 0.08 * a * sin(u) + noise(0, 0.017),
            0.06 * a * cos(0.5 * u) + noise(0, 0.017),
            yaw_rate + noise(0, 0.017),
        )
        return accel, gyro

    def _candidate(self, rms, active, fast_hz):
        if self.state == STOP:
            if not ((active >= 0.55 and rms >= 1.15) or (active >= 0.75 and rms >= 0.65)):
                return STOP
        else:
            window = self.samples[-(CADENCE_WINDOW_MS // DT_MS + 1) :]
            peaks = _peaks(window, self.state)
            age = (len(window) - 1 - peaks[-1]) * DT_MS if peaks else CADENCE_WINDOW_MS
            if age >= CADENCE_QUIET_MS[self.state] and _stats(self.samples[-8:])[1] < HEAD_GYRO * 0.5:
                return STOP
            if rms < 0.55 and active < 0.60:
                return STOP
        if rms < (1.30 if self.state >= NORMAL else 1.50):
            return SLOW
        # MotionProfile.adultV46m3 inherits adult.fastWalkExitThreshold = 5.30.
        if rms < (5.30 if self.state == FAST else 2.15) or fast_hz < 2.8:
            return NORMAL
        return FAST

    def _publish(self, ms, candidate, masked, fast_hz):
        if candidate == STOP and self.state != STOP:
            if self.stop_since is None:
                self.stop_since = ms
            if ms - self.stop_since >= STOP_FAST_CONFIRM_MS:
                self.pending = self.grace = self.stop_since = self.up_since = None
                self.votes.clear()
                return STOP
        else:
            self.stop_since = None

        # Maintain a continuous 800 ms grace interval even during head turns.
        if candidate == self.state or (candidate > self.state and masked):
            if self.pending is not None or self.up_since is not None:
                if self.grace is None:
                    self.grace = ms
                if ms - self.grace >= 800:
                    self.pending = self.up_since = self.grace = None
                    self.votes.clear()
            return self.state

        self.grace = None
        if candidate > self.state:
            if self.up_since is None:
                self.up_since = ms
            if ms - self.up_since < UNIFIED_PUBLISH_WINDOW_MS:
                return self.state
            self.up_since = self.pending = None
            self.votes.clear()
            rms, _, active, dominant = _stats(self.samples)
            if dominant:
                return self.state
            if rms < 0.55 or active < 0.35:
                return STOP
            if rms >= 2.15 and fast_hz >= 2.8:
                return FAST
            return NORMAL if rms >= 1.50 else SLOW

        # Kotlin linked maps and Python Counter both break ties by insertion.
        if self.pending is None:
            self.pending = ms
            self.votes.clear()
        self.votes[candidate] += 1
        winner = max(self.votes, key=self.votes.get)
        if ms - self.pending >= PUBLISH_CONFIRM_BY_STATE[winner]:
            self.pending = None
            self.votes.clear()
            return winner
        return self.state

    def _attention(self, ms, gyro, yaw):
        if self.state > SLOW:
            self.head, self.trigger, self.stable_yaw = "idle", None, None
        elif self.trigger is not None and ms - self.trigger < 5000:
            return False
        elif self.head == "idle":
            if gyro < HEAD_GYRO * 0.33:
                self.stable_yaw = yaw
            elif gyro > HEAD_GYRO and self.stable_yaw is not None:
                self.head, self.head_since = "turning", ms
        elif self.head == "turning":
            if ms - self.head_since > 3000:
                self.head = "idle"
            elif gyro <= HEAD_GYRO:
                self.head, self.head_since = "settling", ms
        elif gyro > HEAD_GYRO:
            self.head, self.head_since = "turning", ms
        elif ms - self.head_since >= 300:
            self.head = "idle"
            if abs(_angle(yaw - self.stable_yaw)) >= 30:
                self.trigger = ms
                return True
        return False

    def _movement(self):
        if self.state == STOP:
            rms, _, active, dominant = _stats(self.samples[-26:])
            if not dominant and rms >= 0.50 and active >= 0.45:
                self.score = min(1200, self.score + DT_MS)
                self.quiet = 0
            else:
                self.score = max(0, self.score - DT_MS / 2)
                if self.evidence:
                    self.quiet += DT_MS
            if self.score >= 1200:
                self.evidence = True
            if self.quiet < 800:
                return
        self.score = self.quiet = 0
        self.evidence = False

    def sample(self, ms, linear_accel, gyro, yaw_deg):
        """Process one 40 ms sample, returning the two edge events."""
        mag, angular = hypot(*linear_accel), hypot(*gyro)
        self.capture.update(ms, mag, angular)
        self.samples.append((mag, min(mag, 6) ** 2, angular**2))
        if len(self.samples) > UNIFIED_PUBLISH_WINDOW_MS // DT_MS + 1:
            self.samples.pop(0)
        self.rms, gyro_rms, _, masked = _stats(self.samples[-13:])
        self.active = sum(s[1] > 0.25 for s in self.samples) / len(self.samples)
        self.fast_hz = _frequency(self.samples, FAST)
        candidate = self._candidate(self.rms, self.active, self.fast_hz)
        shift = self._attention(ms, gyro_rms, yaw_deg)
        old = self.state
        self.state = self._publish(ms, candidate, masked, self.fast_hz)
        if self.state != SLOW:
            self.slow_since = None
        elif self.slow_since is None:
            self.slow_since = ms
        self._movement()
        if self.state not in (NORMAL, FAST):
            self.moving_since_s = None
        elif self.moving_since_s is None:
            self.moving_since_s = ms / 1000
        if self.state != STOP or self.evidence:
            self.stop_ready_s = None
        elif self.stop_ready_s is None:
            self.stop_ready_s = ms / 1000
        return old != self.state, shift

    def step(self, ms, p):
        """A single live or replay IMU tick, without access to future poses."""
        accel, gyro = self._synthesize(p)
        edge, turn = self.sample(ms, accel, gyro, p["yaw_deg"])
        return hypot(*gyro), edge, turn

    def second(self, t, pose):
        """Sample [t,t+1). Report final levels and any edge within the second."""
        peak = 0.0
        changed = shifted = False
        lag = movement_lag = None
        for ms in range(t * 1000, (t + 1) * 1000, DT_MS):
            p = pose(ms / 1000)
            angular, edge, turn = self.step(ms, p)
            peak = max(peak, angular)
            changed |= edge
            shifted |= turn
            if self.truth is not None and (self.truth == "STOPPED") != (p["motion"] == "STOPPED"):
                self.movement_edge = ms
            if self.movement_edge is not None and (self.state == STOP) == (p["motion"] == "STOPPED"):
                movement_lag = (ms - self.movement_edge) / 1000
                self.movement_edge = None
            if self.truth != p["motion"]:
                self.transition = ms if self.truth is not None else None
                self.truth = p["motion"]
            if self.transition is not None and STATES[self.state] == self.truth:
                lag = (ms - self.transition) / 1000
                self.transition = None
        return self.reading(ms, p, peak, changed, shifted, lag, movement_lag)

    def reading(self, ms, p, peak, changed, shifted, lag=None, movement_lag=None):
        sensor = dict(
            rms=self.rms,
            active_ratio=self.active,
            gyro_peak=peak,
            cadence_hz=_frequency(self.samples, SLOW),
            fast_gate_hz=self.fast_hz,
            yaw_deg=p["yaw_deg"],
            pitch_deg=p["pitch_deg"],
            capture_stable=self.state == STOP and self.capture.stable(ms),
        )
        engine = dict(
            trusted_state=STATES[self.state],
            state_changed=changed,
            head_attention_shift=shifted,
            movement_evidence=self.evidence,
            moving_since_s=self.moving_since_s,
            stop_ready_s=self.stop_ready_s,
            suspected_slow_moving=self.slow_since is not None and ms - self.slow_since >= 3000,
            conversion_match=STATES[self.state] == p["motion"],
            transition_lag_s=lag,
            movement_lag_s=movement_lag,
        )
        return sensor, engine
