"""The timing model run from a saved trace gives what it gave during the run."""
import json

import pytest

from backend import tracer
from backend.tests.test_mars_programs import PROGRAMS, _text
from backend.tests.test_tracer import DATA
from backend.timing_model import replay
from backend.trace import TraceError, compact

CONFIGS = [
    {},
    {"forwarding": False, "predictor": "2bit"},
    {"predictor": "taken", "l1d": {"size": 64, "block": 8, "assoc": 1, "write_policy": "write-through"},
     "l1i": {"size": 64, "block": 4, "assoc": 2}},
]


def same_after_replay(sim, lines, patch):
    """Applies patch on top of the configuration so far, and compares the two models under it."""
    sim.apply_config(patch)
    offline, live = replay(lines, sim.config).view(), sim.timing.view()
    assert json.dumps(offline) == json.dumps(live)
    return offline


@pytest.mark.parametrize("program", sorted(PROGRAMS.glob("*.asm")), ids=lambda p: p.stem)
def test_a_replayed_program_has_the_same_timing(program):
    given = program.with_suffix(".in")
    sim = tracer.load(_text(program))
    lines = list(tracer.run(sim, _text(given).splitlines() if given.exists() else [], limit=5000))
    for patch in CONFIGS:
        assert same_after_replay(sim, lines, patch)["stats"]["instructions"] == len(lines) - 2


def test_exceptions_doubles_and_a_failed_fetch():
    handler = "mfc0 $k0, $14\naddiu $k0, $k0, 4\nmtc0 $k0, $14\neret"
    source = f"""#! text_base: 0x80000000
.text
main:   lui   $t0, {DATA >> 16}
        ldc1  $f2, 8($t0)
        sdc1  $f2, 16($t0)
        lw    $t1, 1($t0)
        addiu $t1, $t1, 1
        jr    $t0
""" + "nop\n" * 90 + handler
    sim = tracer.load(source)
    lines = list(tracer.run(sim))
    assert sim.state == "error" and "insn" not in json.loads(lines[-2])
    for patch in CONFIGS:
        assert same_after_replay(sim, lines, patch)["stats"]["instructions"] == len(lines) - 3


def test_a_shortened_trace_cannot_be_replayed():
    lines = list(tracer.run(tracer.load(".text\nmain: b main"), limit=20))
    with pytest.raises(TraceError, match="shortened"):
        replay(compact(lines, keep=10))


@pytest.mark.parametrize("service, consumer, reg", [
    (1, "move $s0, $v0", None),  # print_int leaves the service number alone
    (5, "move $s0, $v0", 2),
    (6, "mfc1 $s0, $f0", 32),
    (7, "mfc1 $s0, $f1", 33),
    (30, "move $s0, $a1", 5),
    (42, "move $s0, $a0", 4),
    (44, "mfc1 $s0, $f1", 33),
])
def test_dependencies_on_syscall_results(service, consumer, reg):
    sim = tracer.load(f"li $a1, 10\nli $v0, {service}\nsyscall\n{consumer}")
    sim.apply_config({"forwarding": False})
    lines = list(tracer.run(sim, ["1"]))
    event = sim.timing.events[-1]
    assert event["stall"] == (0 if reg is None else 2)
    if reg is not None:
        assert event["hz"]["reg"] == reg
        assert event["hz"]["prod_mn"] == "syscall"
    assert replay(lines, sim.config).view() == sim.timing.view()
    same_after_replay(sim, lines, {"forwarding": True})
    assert sim.timing.events[-1]["stall"] == 0
    # After print_int the service number still comes from the earlier li.
    source = ("MEM/WB", 2) if reg is None else ("EX/MEM", reg)
    assert [(stage, r) for stage, _, r, _ in sim.timing.events[-1]["fwd"]] == [source]


def test_undo_restores_the_pipeline_before_a_completed_read():
    sim = tracer.load("li $v0, 6\nsyscall\nmfc1 $s0, $f0")
    sim.retire_next()
    before = sim.timing.view()
    sim.retire_next()
    assert sim.state == "input_wait"
    assert sim.provide_input("3.25")
    sim.step_backward()
    assert sim.timing.view() == before
    assert 32 not in sim.timing.producers
