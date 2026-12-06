import numpy as np

from orion_pipeline.steps.state_estimation.state import (
    OMEGA,
    PX,
    PY,
    STATE_SIZE,
    THETA,
    A,
    V,
    wrap_angle,
)
from orion_pipeline.steps.state_estimation.state_model_config import CTRAConfig


class CTRAModel:
    """Constant turn rate and acceleration: the car drives an arc whose speed
    changes at a steady rate."""

    def __init__(self, config: CTRAConfig | None = None) -> None:
        self.config = config or CTRAConfig()

    def predict_forward(self, state: np.ndarray, dt: float) -> np.ndarray:
        """Move states of shape (STATE_SIZE,) or (N, STATE_SIZE) forward dt seconds."""
        if state.shape[-1] != STATE_SIZE:
            raise ValueError(f"State must have last dimension {STATE_SIZE}.")

        v, heading = state[..., V], state[..., THETA]
        turn_rate, accel = state[..., OMEGA], state[..., A]
        new_heading = heading + turn_rate * dt

        straight = np.abs(turn_rate) < self.config.straight_threshold
        straight_dx, straight_dy = _straight_displacement(v, accel, heading, dt)
        arc_dx, arc_dy = _arc_displacement(
            v, accel, np.where(straight, 1.0, turn_rate), heading, new_heading, dt
        )

        out = state.copy()
        out[..., PX] = state[..., PX] + np.where(straight, straight_dx, arc_dx)
        out[..., PY] = state[..., PY] + np.where(straight, straight_dy, arc_dy)
        out[..., V] = v + accel * dt
        out[..., THETA] = wrap_angle(new_heading)
        return out

    def process_noise(self, dt: float) -> np.ndarray:
        """Q for a dt step: acceleration and turn rate drift as random walks, and
        position gets its own drift."""
        cfg = self.config
        q = np.zeros((STATE_SIZE, STATE_SIZE))
        for rate, integrated, sigma in (
            (A, V, cfg.sigma_jerk),
            (OMEGA, THETA, cfg.sigma_alpha),
        ):
            var = sigma**2
            q[integrated, integrated] = var * dt**3 / 3
            q[integrated, rate] = q[rate, integrated] = var * dt**2 / 2
            q[rate, rate] = var * dt
        q[PX, PX] = q[PY, PY] = cfg.sigma_pos**2 * dt
        return q


def _straight_displacement(
    v: np.ndarray, accel: np.ndarray, heading: np.ndarray, dt: float
) -> tuple[np.ndarray, np.ndarray]:
    """(dx, dy) driving straight along heading: d = v t + a t^2 / 2."""
    distance = v * dt + 0.5 * accel * dt**2
    return distance * np.cos(heading), distance * np.sin(heading)


def _arc_displacement(
    v: np.ndarray,
    accel: np.ndarray,
    w: np.ndarray,
    heading: np.ndarray,
    new_heading: np.ndarray,
    dt: float,
) -> tuple[np.ndarray, np.ndarray]:
    """(dx, dy) along an arc turning at w rad/s (w must be nonzero)."""
    dx_speed = v * (np.sin(new_heading) - np.sin(heading)) / w
    dy_speed = v * (np.cos(heading) - np.cos(new_heading)) / w
    dx_accel = accel * (
        dt * np.sin(new_heading) / w + (np.cos(new_heading) - np.cos(heading)) / w**2
    )
    dy_accel = accel * (
        -dt * np.cos(new_heading) / w + (np.sin(new_heading) - np.sin(heading)) / w**2
    )
    return dx_speed + dx_accel, dy_speed + dy_accel
