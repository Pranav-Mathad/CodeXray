"""Errors shared by all stages."""


class CodeXrayError(Exception):
    """A failure the command line reports as a message, without a traceback."""


class NotBuiltYet(CodeXrayError):
    """Raised by a stage entry point that is still a stub.

    Carries the lane and the spec section so the message tells the reader where to look.
    """

    def __init__(self, lane: str, spec: str, summary: str) -> None:
        self.lane = lane
        self.spec = spec
        self.summary = summary
        super().__init__(f"not built yet: {summary} (lane '{lane}', spec.md {spec})")
