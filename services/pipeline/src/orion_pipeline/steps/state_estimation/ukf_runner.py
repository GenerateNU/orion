from collections.abc import Callable, Iterable
from dataclasses import dataclass

import numpy as np
import pandas as pd

from orion_pipeline.geo import to_local_xy
from orion_pipeline.steps.state_estimation.ctra_model import CTRAModel
from orion_pipeline.steps.state_estimation.kalman_filter import UnscentedKalmanFilter
from orion_pipeline.steps.state_estimation.state import (
    OMEGA,
    PX,
    PY,
    THETA,
    V,
)
from orion_pipeline.steps.state_estimation.state_model_config import (
    GPS,
    GYRO,
    GYRO_CLIP_MDPS,
    GYRO_CLIPPED_STD_RADPS,
    GYRO_YAW_BIAS_RADPS,
    IMU_UP,
    MPS_PER_MPH,
    RADPS_PER_MDPS,
    SPEED,
    STATIONARY_STD,
    UKFConfig,
)


@dataclass(frozen=True)
class Tick:
    """The filter's state at one tick. The prediction fields are None on a startup tick."""

    time: pd.Timestamp
    x: np.ndarray
    p: np.ndarray
    x_pred: np.ndarray | None
    p_pred: np.ndarray | None
    cross_cov: np.ndarray | None

    @property
    def is_startup(self) -> bool:
        return self.x_pred is None


def _position(states: np.ndarray) -> np.ndarray:
    return states[:, [PX, PY]]


def _speed(states: np.ndarray) -> np.ndarray:
    return states[:, [V]]


def _turn_rate(states: np.ndarray) -> np.ndarray:
    return states[:, [OMEGA]]


def _speed_and_turn_rate(states: np.ndarray) -> np.ndarray:
    return states[:, [V, OMEGA]]


class UKFRunner:
    """Forward UKF pass over time-ordered [time, sensor, values] readings on a 10ms grid.

    Feed readings in any batch size with push(), then call flush() once at the end.
    """

    def __init__(self, config: UKFConfig | None = None) -> None:
        self.config = config or UKFConfig()
        self.model = CTRAModel(self.config.ctra)
        self._updates: dict[str, Callable[[UnscentedKalmanFilter, list[float]], None]]
        self._updates = {
            GPS: self._update_gps,
            SPEED: self._update_speed,
            GYRO: self._update_gyro,
        }

        self.ukf: UnscentedKalmanFilter | None = None
        self.tick_time: pd.Timestamp | None = None
        self.origin: tuple[float, float] | None = None
        self.first_fix: tuple[pd.Timestamp, np.ndarray] | None = None
        self.held: pd.DataFrame | None = None
        self.ticks: list[Tick] = []
        # What _try_start has seen, so start_failure_reason() can say why the
        # filter never started: ticks with a GPS fix, and the farthest a fix got
        # from a first fix still recent enough to start from (None: never two
        # fixes close enough in time).
        self.start_fixes = 0
        self.farthest_start_m: float | None = None

    def push(self, readings: pd.DataFrame) -> list[Tick]:
        """Run the filter over readings and return the finished ticks. The last
        tick's readings are held back, since the next batch may add to them."""
        readings = pd.concat([self.held, readings])
        if readings.empty:
            return []
        tick_times = readings["time"].dt.floor(self.config.tick)
        last_tick = tick_times == tick_times.iloc[-1]
        self._filter(readings[~last_tick])
        self.held = readings[last_tick]
        return self._take_ticks()

    def flush(self) -> list[Tick]:
        """Run the held-back readings and return the remaining ticks."""
        if self.held is not None:
            self._filter(self.held)
            self.held = None
        return self._take_ticks()

    def _take_ticks(self) -> list[Tick]:
        ticks, self.ticks = self.ticks, []
        return ticks

    def _filter(self, readings: pd.DataFrame) -> None:
        """Run the filter over readings, one tick at a time."""
        tick_times = readings["time"].dt.floor(self.config.tick)
        for tick_time, tick_readings in readings.groupby(tick_times):
            self._stop_after_gap(tick_time)
            if self.ukf is None:
                self._try_start(tick_time, tick_readings)
                continue
            self._predict_empty_ticks_until(tick_time)
            self._step(
                tick_time,
                zip(tick_readings["sensor"], tick_readings["values"], strict=True),
            )

    def _stop_after_gap(self, tick_time: pd.Timestamp) -> None:
        """Drop the filter after a silence longer than max_gap, so it restarts."""
        if (
            self.tick_time is not None
            and tick_time - self.tick_time > self.config.max_gap
        ):
            self.ukf = None

    def _predict_empty_ticks_until(self, tick_time: pd.Timestamp) -> None:
        """Step through ticks with no readings, so the grid stays even."""
        assert self.tick_time is not None
        while self.tick_time + self.config.tick < tick_time:
            self._step(self.tick_time + self.config.tick, [])

    def _step(
        self, tick_time: pd.Timestamp, readings: Iterable[tuple[str, list[float]]]
    ) -> None:
        """Predict to tick_time, apply each reading, and record the tick."""
        ukf, prev = self.ukf, self.tick_time
        if ukf is None or prev is None:
            raise RuntimeError("Filter stepped before it was started.")

        prediction = ukf.predict((tick_time - prev).total_seconds())
        for sensor, values in readings:
            self._updates[sensor](ukf, values)

        self.ticks.append(Tick(tick_time, ukf.x.copy(), ukf.P.copy(), *prediction))
        self.tick_time = tick_time

    def _try_start(self, tick_time: pd.Timestamp, readings: pd.DataFrame) -> None:
        """Start once two GPS fixes, close enough in time, are far enough apart
        to give a heading."""
        gps = readings.loc[readings["sensor"] == GPS, "values"]
        if gps.empty:
            return
        lat, lon = gps.iloc[-1]
        if self.origin is None:
            self.origin = (lat, lon)
        xy = np.array(to_local_xy(lat, lon, self.origin))
        self.start_fixes += 1

        if self.first_fix is None or self._is_stale(self.first_fix[0], tick_time):
            self.first_fix = (tick_time, xy)
            return
        distance = float(np.hypot(*(xy - self.first_fix[1])))
        self.farthest_start_m = max(self.farthest_start_m or 0.0, distance)
        if distance >= self.config.min_heading_distance_m:
            self._start(tick_time, xy)

    def start_failure_reason(self) -> str:
        """Why the filter never started, for a run that gave no ticks, in words for
        the team rather than for us: it's shown on the run in the Runs page."""
        cfg = self.config
        window_s = cfg.max_heading_time.total_seconds()
        if self.start_fixes == 0:
            return "The GPS didn't record any locations on this run."
        if self.farthest_start_m is None:
            return (
                f"The GPS recorded locations too rarely (more than {window_s:g} "
                "seconds apart) to follow the car, so there's no track to show."
            )
        # Starting needs min_heading_distance_m covered within max_heading_time.
        min_mph = cfg.min_heading_distance_m / window_s / MPS_PER_MPH
        return (
            f"The car stayed parked or moved slower than about {min_mph:.1f} mph, "
            "too slow to draw a track."
        )

    def _is_stale(self, first_time: pd.Timestamp, tick_time: pd.Timestamp) -> bool:
        """A first fix this old can't start the filter, so parked GPS drift doesn't."""
        return tick_time - first_time > self.config.max_heading_time

    def _start(self, tick_time: pd.Timestamp, xy: np.ndarray) -> None:
        """Start the filter at xy, with heading and speed measured from the first fix."""
        assert self.first_fix is not None
        first_time, first_xy = self.first_fix
        dx, dy = xy - first_xy
        distance = np.hypot(dx, dy)
        speed = distance / (tick_time - first_time).total_seconds()
        x0 = np.array([xy[0], xy[1], speed, np.arctan2(dy, dx), 0.0, 0.0])

        cfg = self.config
        p0 = np.diag(cfg.p0)
        # Both fixes are noisy, so heading is good to ~sqrt(2) * gps_std / distance
        p0[THETA, THETA] = 2 * cfg.gps_std_m**2 / distance**2

        self.ukf = UnscentedKalmanFilter(
            self.model, x0, p0, alpha=cfg.alpha, beta=cfg.beta, kappa=cfg.kappa
        )
        self.tick_time = tick_time
        self.first_fix = None
        self.ticks.append(Tick(tick_time, x0, p0.copy(), None, None, None))

    def _update_gps(self, ukf: UnscentedKalmanFilter, values: list[float]) -> None:
        assert self.origin is not None
        lat, lon = values
        _apply(
            ukf,
            np.array(to_local_xy(lat, lon, self.origin)),
            _position,
            self.config.gps_std_m,
        )

    def _update_speed(self, ukf: UnscentedKalmanFilter, values: list[float]) -> None:
        """Apply a speed reading (mph); a near-zero one also holds the car parked."""
        z = np.array([values[0] * MPS_PER_MPH])
        _apply(ukf, z, _speed, self.config.speed_std_mps)
        if abs(z[0]) < self.config.stationary_speed_mps:
            _hold_parked(ukf)

    def _update_gyro(self, ukf: UnscentedKalmanFilter, values: list[float]) -> None:
        """Apply a gyro reading (mdps per axis) as a turn rate."""
        z = np.array([_yaw_rate(values)])
        if np.max(np.abs(values)) >= GYRO_CLIP_MDPS:
            _update_clipped_gyro(ukf, z)
        else:
            _apply(ukf, z, _turn_rate, self.config.gyro_std_radps)


def _apply(
    ukf: UnscentedKalmanFilter,
    z: np.ndarray,
    h: Callable[[np.ndarray], np.ndarray],
    noise_std: float,
) -> None:
    ukf.update(z, h, noise_std**2 * np.eye(len(z)))


def _hold_parked(ukf: UnscentedKalmanFilter) -> None:
    """Pull speed and turn rate to 0, so GPS jitter while parked isn't motion."""
    ukf.update(np.zeros(2), _speed_and_turn_rate, np.diag(np.square(STATIONARY_STD)))


def _yaw_rate(gyro_mdps: list[float]) -> float:
    """Gyro axes (mdps) -> yaw rate about the car's up axis (rad/s), bias removed."""
    yaw = np.dot(gyro_mdps, IMU_UP) * RADPS_PER_MDPS
    return float(yaw - GYRO_YAW_BIAS_RADPS)


def _update_clipped_gyro(ukf: UnscentedKalmanFilter, z: np.ndarray) -> None:
    """A clipped reading only says the car turns at least this fast, so it can
    pull the turn rate up toward it but never back down."""
    turn_rate = ukf.x[OMEGA]
    if np.sign(turn_rate) == np.sign(z[0]) and abs(turn_rate) >= abs(z[0]):
        return
    _apply(ukf, z, _turn_rate, GYRO_CLIPPED_STD_RADPS)
