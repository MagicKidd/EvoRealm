"""V1 headless pedometry. Synthetic cadence and impact follow MotionMirror.

Only step timing, noisy stride and estimated direction feed the relative trail.
The map is used to synthesize direction of travel, never to set step length,
the origin, or an endpoint. These are simulation priors, not device calibration.
"""

from collections import deque
from math import atan2, cos, degrees, hypot, radians, sin
from random import Random


def _angle(deg):
    return (deg + 180) % 360 - 180


class WalkMeterSim:
    def __init__(self, seed=0, stride_noise=0.04):
        self.rng = Random(seed)
        self.stride_noise = stride_noise
        self.epoch = 0
        self.interrupt()

    def interrupt(self):
        self.epoch += 1
        self.at_ms = self.confirmed = None
        self.previous_xy = self.heading = self.heading_at = None
        self.axis = self.turn_axis = self.pending = None
        self.distance = self.x = self.y = self.phase = 0.0
        self.head_yaw = 0.0
        self.turns = self.point_seq = 0
        self.key_points = deque(maxlen=16)
        self.key_heading = 0
        self.unlocated = False

    def step(self, at_ms, pose):
        """Hold the foot bearing between browser samples, independently of head turns."""
        if self.at_ms is not None and not 0 <= at_ms - self.at_ms <= 500:
            self.interrupt()
        xy = pose["x_m"], pose["y_m"]
        speed = pose["true_speed_mps"]
        if speed <= 0:
            self.heading = None
        elif self.previous_xy and xy != self.previous_xy:
            self.heading = degrees(atan2(xy[1] - self.previous_xy[1], xy[0] - self.previous_xy[0]))
            self.heading_at = at_ms
        elif self.heading_at is None or at_ms - self.heading_at > 500:
            self.heading = None
        self.previous_xy = xy
        self.sample(at_ms, speed, pose["yaw_deg"], self.heading)

    def sample(self, at_ms, speed_mps, head_yaw_deg, travel_yaw_deg=None):
        """Consume one tick. A missing bearing must not fall back to gaze."""
        if self.at_ms is not None and not 0 <= at_ms - self.at_ms <= 500:
            self.interrupt()
        if self.unlocated and travel_yaw_deg is not None and speed_mps > 0:
            # The missing vector cannot be recovered. Establish a fresh
            # axis without joining it to the old endpoint.
            xy = self.previous_xy
            self.interrupt()
            self.previous_xy, self.heading, self.heading_at = xy, travel_yaw_deg, at_ms
        dt = 0 if self.at_ms is None else (at_ms - self.at_ms) / 1000
        self.at_ms = at_ms
        self.head_yaw = _angle(head_yaw_deg)
        if speed_mps <= 0:
            self.phase = 0.0
            if self.pending and at_ms - self.pending[0] >= 600:
                self._commit(None)
            return

        # Integrate the vertical impact oscillator, accepting one peak per
        # cycle. Its amplitude is below the walking gate for stationary noise.
        hz = min(3.35, 1.15 + 1.15 * speed_mps)
        self.phase += dt * hz * self.rng.gauss(1, 0.025)
        if self.phase < 1:
            return
        self.phase %= 1
        peak = (0.63 + 1.47 * min(speed_mps, 2.3)) * self.rng.gauss(1, self.stride_noise)
        if peak < 0.65:
            return
        stride = min(1.1, (peak - 0.63) / (1.47 * hz))
        self.distance += stride
        if travel_yaw_deg is None:
            # An unplaced step breaks the axis. Preserve distance but do not
            # publish an endpoint assembled across the missing direction.
            self.unlocated = True
            self.pending = None
            return
        if self.unlocated:
            return
        if self.axis is None:
            self.axis = travel_yaw_deg
            self.turn_axis = 0
        bearing = _angle(travel_yaw_deg - self.axis + self.rng.gauss(0, 2))
        if self.pending:
            self._commit(bearing)
        self.pending = at_ms, stride, bearing

    def _commit(self, next_bearing):
        # Delay by one step. Require directional agreement before announcing
        # a turn. A stable stop can settle the final pending step.
        at_ms, stride, bearing = self.pending
        if not self.point_seq:
            self.point_seq = 1
            self._vertex(0)
        if (abs(_angle(bearing - self.turn_axis)) >= 45 and next_bearing is not None
                and abs(_angle(next_bearing - bearing)) < 30):
            self._vertex(bearing)
            self.turns += 1
            self.turn_axis = bearing
        self.x += stride * sin(radians(bearing))
        self.y -= stride * cos(radians(bearing))
        self.point_seq += 1
        if abs(_angle(bearing - self.key_heading)) >= 18 and self._vertex_distance() >= 2:
            self._vertex(bearing)
        self.confirmed = at_ms
        self.pending = None

    def _vertex_distance(self):
        _, x, y = self.key_points[-1]
        return hypot(self.x - x, self.y - y)

    def _vertex(self, heading):
        self.key_heading = heading
        if not self.key_points or self._vertex_distance() >= .1:
            self.key_points.append((self.point_seq, self.x, self.y))

    def path_delta(self, after_seq=0):
        if self.confirmed is None or self.unlocated or self.point_seq <= after_seq:
            return []
        points = []
        for seq, x, y in (*self.key_points, (self.point_seq, self.x, self.y)):
            if seq <= after_seq:
                continue
            point = dict(seq=seq, x=round(x, 1), y=round(y, 1))
            if points and (points[-1]["x"], points[-1]["y"]) == (point["x"], point["y"]):
                points[-1] = point
            else:
                points.append(point)
        return points

    def snapshot(self):
        known = self.confirmed is not None and not self.unlocated
        return dict(
            walkEpoch=self.epoch, walkDistanceM=round(self.distance, 1),
            confirmedAtMs=self.confirmed if known else None,
            xM=round(self.x, 1) if known else None, yM=round(self.y, 1) if known else None,
            turnSeq=self.turns, headYawDeg=self.head_yaw,
        )
