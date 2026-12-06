from dataclasses import dataclass, field

import numpy as np
import pandas as pd

MPS_PER_MPH = 0.44704
RADPS_PER_MDPS = np.pi / 180 / 1000

# Sensor names in cleaned_data
GPS = "gps_location"
SPEED = "vcu_speed"
GYRO = "vcu_imu_gyro"
SENSORS = (GPS, SPEED, GYRO)

# The IMU board is tilted ~30 deg, so yaw rate is the gyro projected onto
# IMU_UP, gravity in the IMU's axes (median vcu_imu_accel on recorded runs).
# Left turns read positive, like OMEGA.
IMU_UP = np.array([-0.859, -0.037, 0.511])
GYRO_YAW_BIAS_RADPS = 0.0075
# The logged gyro saturates at +-8192 mdps per axis, below cornering yaw rates
GYRO_CLIP_MDPS = 8191.0

GPS_STD_M = 3.4
# Noise for a clipped gyro reading, used only when it pulls the turn rate up
GYRO_CLIPPED_STD_RADPS = 0.1
# How tightly a parked car's [speed m/s, turn rate rad/s] are held at 0
STATIONARY_STD = (0.05, 0.01)


@dataclass(frozen=True)
class CTRAConfig:
    """Process noise and straight-line cutoff for the CTRA model, swept on recorded runs."""

    sigma_jerk: float = 15.0  # m/s^3, acceleration drift
    sigma_alpha: float = 0.5  # rad/s^2, turn rate drift; >= 2 broke the covariance
    # m/sqrt(s), position drift the motion doesn't explain; above ~4 the track
    # follows GPS jitter, without it speed spiked past 100 m/s on run a0aed523
    sigma_pos: float = 4.0
    straight_threshold: float = 1e-3  # rad/s, below this the car drives straight


@dataclass(frozen=True)
class UKFConfig:
    """Settings for UKFRunner and its filter."""

    tick: pd.Timedelta = pd.Timedelta("10ms")
    # A longer silence restarts the filter instead of extrapolating
    max_gap: pd.Timedelta = pd.Timedelta("1s")
    # The two starting GPS fixes must be this far apart and this close in time
    min_heading_distance_m: float = 10.0
    max_heading_time: pd.Timedelta = pd.Timedelta("5s")
    # Slower speed readings mean parked: speed and turn rate are held at 0
    stationary_speed_mps: float = 0.2

    gps_std_m: float = GPS_STD_M
    speed_std_mps: float = 2.0
    gyro_std_radps: float = 0.5  # vibration while driving

    # Starting variance of [px, py, v, theta, omega, a]; theta's is replaced at
    # startup by what the two fixes give
    p0: tuple[float, ...] = (GPS_STD_M**2, GPS_STD_M**2, 1.0**2, 0.3**2, 0.5**2, 2.0**2)
    # Unscented transform; alpha = 1 keeps every covariance weight non-negative
    alpha: float = 1.0
    beta: float = 2.0
    kappa: float = 0.0
    ctra: CTRAConfig = field(default_factory=CTRAConfig)
