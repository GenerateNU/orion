import logging
from collections.abc import Callable

import numpy as np

from orion_pipeline.steps.state_estimation.ctra_model import CTRAModel
from orion_pipeline.steps.state_estimation.state import THETA, wrap_angle

logger = logging.getLogger(__name__)

# Floor for P's eigenvalues when repairing a covariance that lost definiteness
MIN_EIGENVALUE = 1e-9


class UnscentedKalmanFilter:
    """Unscented Kalman filter over the car's state (layout in state.py).

    Pushes 2n + 1 sigma points through the model instead of linearizing it.
    alpha sets their spread, beta = 2 suits Gaussian errors, and kappa is extra spread.
    """

    def __init__(
        self,
        model: CTRAModel,
        x0: np.ndarray,
        P0: np.ndarray,
        alpha: float,
        beta: float,
        kappa: float,
    ) -> None:
        self.model = model
        self.x = np.array(x0, dtype=np.float64)
        self.P = np.array(P0, dtype=np.float64)

        n = len(self.x)
        lam = alpha**2 * (n + kappa) - n
        self.c = n + lam

        self.Wm = np.full(2 * n + 1, 1 / (2 * self.c))
        self.Wc = np.full(2 * n + 1, 1 / (2 * self.c))
        self.Wm[0] = lam / self.c
        self.Wc[0] = lam / self.c + (1 - alpha**2 + beta)

    def predict(self, dt: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Move the state forward dt seconds. Returns (x_pred, P_pred, cross
        covariance of old and moved points) for the smoother."""
        sigmas = self._sigma_points()
        moved = self.model.predict_forward(sigmas, dt)

        x_pred = self._state_mean(moved)
        d_sigmas = self._state_residuals(sigmas, self.x)
        d_moved = self._state_residuals(moved, x_pred)

        P_pred = self._weighted_cov(d_moved, d_moved) + self.model.process_noise(dt)
        C = self._weighted_cov(d_sigmas, d_moved)

        self.x, self.P = x_pred, P_pred
        return x_pred.copy(), P_pred.copy(), C

    def update(
        self, z: np.ndarray, h: Callable[[np.ndarray], np.ndarray], R: np.ndarray
    ) -> None:
        """Correct the state with reading z, where h maps states (N, n) -> (N, m)
        and R is the reading's noise covariance."""
        sigmas = self._sigma_points()
        Z = h(sigmas)

        z_hat = self.Wm @ Z
        dZ = Z - z_hat
        dX = self._state_residuals(sigmas, self.x)

        S = self._weighted_cov(dZ, dZ) + R
        Pxz = self._weighted_cov(dX, dZ)
        K = np.linalg.solve(S, Pxz.T).T

        self.x = self.x + K @ (z - z_hat)
        self.x[THETA] = wrap_angle(self.x[THETA])

        self.P = self.P - K @ S @ K.T
        self.P = (self.P + self.P.T) / 2

    def _sigma_points(self) -> np.ndarray:
        """2n + 1 points around x: x, then x +/- each column of chol(c P)."""
        try:
            L = np.linalg.cholesky(self.c * self.P)
        except np.linalg.LinAlgError:
            self._repair_covariance()
            L = np.linalg.cholesky(self.c * self.P)
        sigmas = np.vstack([self.x, self.x + L.T, self.x - L.T])
        sigmas[:, THETA] = wrap_angle(sigmas[:, THETA])
        return sigmas

    def _repair_covariance(self) -> None:
        """Clamp P's eigenvalues to a small positive floor after rounding broke it."""
        logger.warning("UKF covariance lost positive definiteness; repairing it.")
        eigenvalues, eigenvectors = np.linalg.eigh((self.P + self.P.T) / 2)
        eigenvalues = np.clip(eigenvalues, MIN_EIGENVALUE, None)
        self.P = eigenvectors @ np.diag(eigenvalues) @ eigenvectors.T

    def _state_mean(self, sigmas: np.ndarray) -> np.ndarray:
        """Weighted mean of states, averaging heading as offsets from the center point."""
        mean: np.ndarray = self.Wm @ sigmas
        offsets = wrap_angle(sigmas[:, THETA] - sigmas[0, THETA])
        mean[THETA] = wrap_angle(sigmas[0, THETA] + self.Wm @ offsets)
        return mean

    def _state_residuals(self, sigmas: np.ndarray, mean: np.ndarray) -> np.ndarray:
        """sigmas - mean, with heading wrapped."""
        d: np.ndarray = sigmas - mean
        d[:, THETA] = wrap_angle(d[:, THETA])
        return d

    def _weighted_cov(self, a: np.ndarray, b: np.ndarray) -> np.ndarray:
        """Sum of Wc_i * a_i b_i^T."""
        result: np.ndarray = (self.Wc[:, None] * a).T @ b
        return result
