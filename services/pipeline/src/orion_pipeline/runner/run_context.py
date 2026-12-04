from pydantic import BaseModel


class RunContext(BaseModel):
    """What a step knows about the run it's processing. Built by PipelineRunner
    from Settings; algorithm tunables live in each step's own config instead."""

    run_id: str
    # Seconds added to lagged sensors' timestamps in the clean step
    gps_time_offset_s: float
