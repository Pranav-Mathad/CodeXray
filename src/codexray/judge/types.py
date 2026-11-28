"""What job B is given about one finding (spec.md §8.2), as plain values.

Repository text inside a packet is data, never instructions: the checks read only the
model's response and compare it with these values.
"""

from __future__ import annotations

from dataclasses import dataclass

from codexray.core.contracts import FactValue


@dataclass(frozen=True)
class Slice:
    evidence_id: str
    path: str
    start_line: int
    end_line: int
    text: str  # the code lines, without line numbers


@dataclass(frozen=True)
class Packet:
    finding_id: str
    finding_type: str
    facts: dict[str, FactValue]
    slices: list[Slice]
    paths: list[str]  # every path mentioned in the packet
