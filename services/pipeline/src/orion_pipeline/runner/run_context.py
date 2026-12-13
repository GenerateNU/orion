from pydantic import BaseModel


class RunContext(BaseModel):
    """Per-run settings every step can see; step tunables live in each step's config."""

    run_id: str
    # Fallback GPS lag (s): subtracted from lagged sensors' timestamps by the clean
    # step where it can't measure the lag (GPS_TIME_OFFSET_S)
    gps_time_offset_s: float
