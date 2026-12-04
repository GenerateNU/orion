from pydantic import BaseModel


class RunContext(BaseModel):
    """Per-run settings every step can see; step tunables live in each step's config."""

    run_id: str
    # Seconds added to lagged sensors' timestamps in the clean step
    gps_time_offset_s: float
