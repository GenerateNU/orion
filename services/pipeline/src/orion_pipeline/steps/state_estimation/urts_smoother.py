"""Unscented Rauch-Tung-Striebel smoother over UKFRunner output."""

from collections.abc import Iterator, Sequence

import numpy as np

from orion_pipeline.steps.state_estimation.state import THETA, wrap_angle
from orion_pipeline.steps.state_estimation.ukf_runner import Tick


def smooth(ticks: Sequence[Tick]) -> list[np.ndarray]:
    """The smoothed state at each tick. Each stretch between filter restarts is
    smoothed on its own."""
    states: list[np.ndarray] = []
    for segment in _split_at_restarts(ticks):
        states.extend(_smooth_segment(segment))
    return states


def _split_at_restarts(ticks: Sequence[Tick]) -> Iterator[list[Tick]]:
    segment: list[Tick] = []
    for tick in ticks:
        if tick.is_startup and segment:
            yield segment
            segment = []
        segment.append(tick)
    if segment:
        yield segment


def _smooth_segment(segment: list[Tick]) -> list[np.ndarray]:
    """Backward pass over one unbroken segment; its last tick stays as filtered."""
    x, p = segment[-1].x, segment[-1].p
    states = [x]
    for k in range(len(segment) - 2, -1, -1):
        x, p = smooth_step(segment[k], segment[k + 1], x, p)
        states.append(x)
    return states[::-1]


def smooth_step(
    tick: Tick, next_tick: Tick, next_x: np.ndarray, next_p: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Pull tick toward the smoothed next tick (next_x, next_p), through the
    prediction stored on next_tick. Returns the smoothed (x, P)."""
    x_pred, p_pred, cross_cov = next_tick.x_pred, next_tick.p_pred, next_tick.cross_cov
    if x_pred is None or p_pred is None or cross_cov is None:
        raise ValueError("next_tick has no prediction; it is a restart.")
    gain = np.linalg.solve(p_pred, cross_cov.T).T

    residual = next_x - x_pred
    residual[THETA] = wrap_angle(residual[THETA])
    x = tick.x + gain @ residual
    x[THETA] = wrap_angle(x[THETA])

    p = tick.p + gain @ (next_p - p_pred) @ gain.T
    return x, (p + p.T) / 2
