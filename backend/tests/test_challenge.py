"""Challenges (docs/spec/challenge-v1.md): what the reader refuses, and what a check says about each kind of mistake."""
import copy
import re
from pathlib import Path

import pytest

from backend.challenge import STOP_AFTER, Challenge, ChallengeError, Program, parse
from backend.isa import module

ISA = module("mips32")
SPEC = Path(__file__).resolve().parents[2] / "docs" / "spec" / "challenge-v1.md"
BASE = {"format": 1, "id": "a-task", "version": 1, "isa": "mips32", "title": "A task", "topic": "Basics", "level": "Core",
        "teaches": "Something.", "brief": "Do it.", "solution": [{"file": "solution.s", "name": "One"}]}
SUM = {**BASE, "test": [
    {"name": "three numbers", "data": {"numbers": [3, -4, 5]}, "registers": {"$a0": "@numbers", "$a1": 3}, "registers_after": {"$s0": 4}},
    {"name": "an empty array", "data": {"numbers": [99]}, "registers": {"$a0": "@numbers", "$a1": 0}, "registers_after": {"$s0": 0}}]}
SUM_LOOP = """\
move $s0, $zero
blez $a1, done
next:
lw $t0, 0($a0)
addu $s0, $s0, $t0
addiu $a0, $a0, 4
addiu $a1, $a1, -1
bgtz $a1, next
done:
"""


def task(*tests, **keys):
    """A challenge with these tests; a test without a name gets one."""
    return Challenge({**BASE, "test": [{"name": f"test {n}", **t} for n, t in enumerate(tests)], **keys})


def check(challenge, source, n=0):
    return Program(challenge, source).check(n)


def said(challenge, source, n=0):
    """(status, message, line) of a check."""
    result = check(challenge, source, n)
    return result["status"], result["message"], result["line"]


def call(source, **test):
    """What the check says about a routine f."""
    return said(task(test, routine="f"), source)


# --- Passing ---------------------------------------------------------------------------------------------

def test_a_correct_program_passes():
    challenge = Challenge(SUM)
    for end in ("", "li $v0, 10\nsyscall", "li $a0, 3\nli $v0, 17\nsyscall"):
        program = Program(challenge, SUM_LOOP + end)
        results = [program.check(0), program.check(1)]
        assert [r["status"] for r in results] == ["passed", "passed"]
        assert all(r["message"] is r["line"] is r["expected"] is r["actual"] is None and r["goals"] == [] for r in results)
    assert check(challenge, SUM_LOOP)["costs"] == {"instructions": 17, "cycles": 29, "stalls": 6}


def test_a_check_is_the_same_each_time_and_changes_nothing():
    challenge = Challenge(copy.deepcopy(SUM))
    program = Program(challenge, SUM_LOOP)
    assert program.check(0) == program.check(0) == check(challenge, SUM_LOOP)
    assert challenge.data == SUM


def test_chance_and_time_are_the_same_each_time():
    challenge = task({"output": "x"})
    source = "li $v0, 41\nsyscall\nli $v0, 1\nsyscall\nli $v0, 30\nsyscall\nli $v0, 1\nsyscall"
    first, second = (check(challenge, source)["actual"] for _ in range(2))
    assert first == second and re.fullmatch(r"-?\d{5,}", first)


def test_values_in_memory():
    """Words, texts, bytes, unknown bytes and addresses, before and after."""
    challenge = task({
        "data": {"words": [1, "@text+2", 0xffffffff], "text": "@ab", "raw": {"bytes": [-1, 7]}, "room": {"space": 8}},
        "args": ["@words", "@text", "@raw", "@room"], "returns": "@text+2",
        "data_after": {"room": "@ab", "words": [-1]}}, routine="f")
    source = """
f:  li $t0, -1
    sw $t0, 0($a0)
    lw $v0, 4($a0)
    lw $t0, 0($a1)
    sw $t0, 0($a3)
    lbu $t1, 0($a2)
    bne $t1, 255, bad
    lbu $t1, 1($a2)
    bne $t1, 7, bad
    lbu $t1, 7($a3)
    bne $t1, 0xaa, bad
    jr $ra
bad: li $v0, 0
    jr $ra"""
    assert said(challenge, source) == ("passed", None, None)


def test_labels_of_the_program():
    challenge = task({"labels": {"array": [5, 6], "n": 2}, "labels_after": {"total": 11, "array": [5, 6]}})
    source = ".data\narray: .space 40\nn: .word 0\ntotal: .word 0\n.text\nlw $t0, array\nlw $t1, array+4\nlw $t2, n\naddu $t0, $t0, $t1\nsw $t0, total"
    assert said(challenge, source) == ("passed", None, None)
    assert said(challenge, source.replace("addu", "subu")) == ("failed", "The word at `total` is -1, expected 11.", 10)
    assert said(challenge, source.replace("n: .word 0", ""))[0] == "not-built"
    assert said(challenge, "nop") == ("not-built", "The tests use `array`: your program needs that label in its data.", None)
    assert said(task({"labels": {"a": "long text"}, "output": ""}), ".data\na: .space 9\n.text\nnop") == (
        "not-built", "The tests need 10 bytes at `a`, in the data of your program.", None)
    assert said(task({"labels": {"main": 1}, "output": ""}), ".text\nmain: nop")[0] == "not-built"


def test_a_value_has_to_fit_before_the_next_label():
    challenge = task({"labels": {"array": [1, 2, 3]}, "output": ""})
    source = ".data\narray: .space {}\nn: .word 7\nm: .word 1\n.text\nnop"
    assert said(challenge, source.format(12))[0] == "passed"
    assert said(challenge, source.format(8)) == ("not-built", "The tests need 12 bytes at `array`, in the data of your program.", None)


def test_a_global_main_is_where_a_program_starts():
    challenge = task({"registers_after": {"$t0": 1}})
    assert said(challenge, ".globl main\nli $t0, 2\nmain: li $t0, 1")[0] == "passed"


def test_input_and_output():
    challenge = task({"input": ["4", "5"], "output": "First? Second? 9\n"})
    source = """.data
a: .asciiz "First? "
b: .asciiz "Second? "
.text
li $v0, 4
la $a0, a
syscall
li $v0, 5
syscall
move $t0, $v0
li $v0, 4
la $a0, b
syscall
li $v0, 5
syscall
addu $a0, $v0, $t0
li $v0, 1
syscall"""
    assert said(challenge, source) == ("passed", None, None)
    assert said(challenge, source.replace("addu", "subu")) == (
        "failed", 'Line 1 of the output is "First? Second? 1", expected "First? Second? 9".', None)


# --- What a failed test says -----------------------------------------------------------------------------

def test_wrong_values():
    challenge = Challenge(SUM)
    assert said(challenge, SUM_LOOP.replace("blez $a1, done", "nop"), 1) == ("failed", "`$s0` is 99, expected 0.", 5)
    assert said(challenge, "nop") == ("failed", "`$s0` was never set, expected 4.", None)
    assert said(challenge, "") == ("failed", "`$s0` was never set, expected 4.", None)
    assert said(challenge, SUM_LOOP.replace("move $s0, $zero", "nop")) == (
        "failed", "`$s0` is 0xbad01014, expected 4. It was worked out with a register that was never set.", 5)
    given = task({"registers": {"$s0": 5}, "registers_after": {"$s0": 10}})
    assert said(given, "nop") == ("failed", "`$s0` is 5, expected 10.", None) and check(given, "nop")["actual"] == "5"
    result = check(challenge, "li $s0, -4")
    assert (result["expected"], result["actual"], result["line"], result["status"]) == ("4", "-4", 1, "failed")
    assert call("f: li $v0, 5\njr $ra", returns=0xffffffff)[1] == "`$v0` is 5, expected 4294967295."
    assert call("f: addiu $v0, $a0, 4\njr $ra", data={"x": [1, 2]}, args=["@x"], returns="@x")[1] == "`$v0` is @x+4, expected @x."
    assert call("f: li $v0, 4\njr $ra", data={"x": [1, 2]}, args=["@x"], returns="@x+4")[1] == "`$v0` is 0x00000004, expected @x+4."


def test_numbers_are_compared_as_32_bits():
    assert call("f: li $v0, -1\njr $ra", returns=0xffffffff)[0] == call("f: li $v0, -1\njr $ra", returns=-1)[0] == "passed"


def test_memory_that_differs():
    def swap(source, after=None, block=(3, 7, 9)):
        return said(task({"data": {"numbers": list(block)}, "registers": {"$a0": "@numbers"},
                          **({"data_after": {"numbers": after}} if after else {"output": ""})}), source)

    assert swap("lw $t0, 0($a0)\nsw $t0, 4($a0)", [7, 3]) == ("failed", "The word at `numbers` is 3, expected 7.", None)
    assert swap("li $t0, 5\nsw $t0, 4($a0)", [3, 8]) == ("failed", "The word at `numbers`+4 is 5, expected 8.", 2)
    rest = " The task does not say that this changes, so it must stay as it was."
    assert swap("li $t0, 5\nsw $t0, 8($a0)", [3, 7]) == ("failed", "The word at `numbers`+8 is 5, expected 9." + rest, 2)
    assert swap("li $t0, 5\nsb $t0, 4($a0)") == ("failed", "The word at `numbers`+4 is 5, expected 7." + rest, 2)


def test_texts_that_differ():
    def copy(source, room=8, expected="ab"):
        return said(task({"data": {"to": {"space": room}}, "registers": {"$a0": "@to"}, "data_after": {"to": expected}}), source)

    a, b = "li $t0, 97\nsb $t0, 0($a0)\n", "li $t0, 98\nsb $t0, 1($a0)\n"
    assert copy(a + b + "sb $zero, 2($a0)")[0] == "passed"
    assert copy(a + b) == ("failed", '`to` is "ab\u00aa", expected "ab". There is no zero at its end.', None)
    assert copy("") == ("failed", "The byte at `to` is 170, expected 97.", None)      # no text was ever there
    assert copy("", expected="") == ("failed", "The byte at `to` is 170, expected 0.", None)
    assert copy(a, expected="") == ("failed", '`to` is "a", expected "".', 2)
    assert copy(a + "sb $t0, 1($a0)\nsb $zero, 2($a0)") == ("failed", '`to` is "aa", expected "ab".', 3)
    assert copy(a + b + "sb $zero, 2($a0)\nsb $zero, 7($a0)") == (
        "failed", "The byte at `to`+7 is 0, expected 170. The task does not say that this changes, so it must stay as it was.", 6)


def test_memory_that_belongs_to_nobody():
    def touch(instruction, data={"first": [1], "second": "abcde"}):
        return said(task({"data": data, "registers": {"$a0": "@first", "$a1": "@second"}, "output": ""}), instruction)

    assert touch("lw $t0, 4($a0)") == ("failed", "Line 1 reads memory behind the end of `first`.", 1)
    assert touch("sw $t0, -4($a0)") == ("failed", "Line 1 writes to memory before the start of `first`.", 1)
    assert touch("lb $t0, -1($a1)") == ("failed", "Line 1 reads memory before the start of `second`.", 1)
    assert touch("lb $t0, 69($a1)") == ("failed", "Line 1 reads memory behind the end of `second`.", 1)
    assert touch("lb $t0, 70($a1)")[0] == touch("lb $t0, -65($a0)")[0] == "passed"
    assert touch("lw $t0, 4($a1)")[0] == "passed"                   # the whole last word can be read
    assert touch("sb $zero, 6($a1)") == ("failed", "Line 1 writes to memory behind the end of `second`.", 1)
    assert touch("li $v0, 8\nli $a1, 10\nsyscall")[1] == "Line 3 asks for more input than the test types (0 lines)."
    read = task({"data": {"to": [1]}, "registers": {"$a0": "@to"}, "input": ["four"], "output": ""})
    assert said(read, "li $v0, 8\nli $a1, 10\nsyscall") == ("failed", "Line 3 writes to memory behind the end of `to`.", 3)
    assert said(task({"output": ""}), ".data\nx: .word 1\n.text\nsw $zero, x+8")[0] == "passed"     # as in Run


def test_the_stack_of_the_caller():
    f = "f: sw $s0, {0}($sp)\nlw $s0, {0}($sp)\nli $v0, 1\njr $ra"
    message = "Line 1 writes over the stack of the program that called: make room by lowering `$sp` first."
    assert call(f.format(0), returns=1) == ("failed", message, 1)
    assert call(f.format(8), returns=1) == ("failed", message, 1)
    assert call(f.format(-4), returns=1)[0] == "passed"
    assert call("f: lw $t0, 0($sp)\nli $v0, 1\njr $ra", returns=1)[0] == "passed"


def test_a_return_address_that_a_call_replaced():
    leaf = "g: move $v0, $a0\n jr $ra\n"
    lost = "`$ra` before a call, and load it again before `jr $ra`."
    test = {"args": [3], "returns": 3}
    assert call("f: jal g\n jr $ra\n" + leaf, **test) == (
        "failed", f"Line 2 does not return to the caller, because the call on line 1 changed `$ra`. Save {lost}", 2)
    saved = "f: addiu $sp, $sp, -4\n sw $ra, 0($sp)\n jal g\n jal g\n lw $ra, 0($sp)\n addiu $sp, $sp, 4\n jr $ra\n"
    assert call(saved + leaf, **test)[0] == "passed"
    # Recursion, with the address saved and without; the last call returns to the right place in both
    down = " blez $a0, done\n addiu $a0, $a0, -1\n jal f\n"
    keep = "f: addiu $sp, $sp, -4\n sw $ra, 0($sp)\n" + down + "done: lw $ra, 0($sp)\n addiu $sp, $sp, 4\n li $v0, 3\n jr $ra\n"
    assert call(keep, **test)[0] == "passed"
    assert lost in call("f:" + down + "done: li $v0, 3\n jr $ra\n", **test)[1]
    # A call in two instructions, and the address kept in another register
    assert call("f: move $t9, $ra\n la $ra, back\n j g\nback: move $ra, $t9\n jr $ra\n" + leaf, **test)[0] == "passed"
    # In a program too, whose own routine loses it
    program = task({"registers": {"$a0": 3}, "registers_after": {"$s0": 3}})
    assert lost in said(program, "jal f\n b done\nf: jal g\n jr $ra\n" + leaf + "done:")[1]
    # The program itself has nothing to save
    for source, line in (("jal g\n jr $ra\n" + leaf, 2), ("jal g\n move $s0, $v0\n" + leaf, 4)):
        status, message, at = said(program, source)
        assert (status, at) == ("failed", line) and message.startswith(f"No call is waiting for the `jr $ra` on line {line}: the program has run on")
    assert said(program, "jal g\n move $s0, $v0\n li $v0, 10\n syscall\n" + leaf)[0] == "passed"
    assert said(program, "la $ra, back\n j g\nback: move $s0, $v0\n b done\n" + leaf + "done:")[0] == "passed"


def test_registers_that_are_not_given_back():
    assert call("f: li $s0, 4\nli $v0, 1\njr $ra", returns=1) == ("failed", "`$s0` was not given back as it was. Line 1 changed it last.", 1)
    assert call("f: addiu $sp, $sp, -4\nli $v0, 1\njr $ra", returns=1)[1].startswith("`$sp` was not given back")
    assert call("f: li $t0, 4\nli $v0, 1\njr $ra", returns=1)[0] == "passed"


def test_routines_that_do_not_return():
    assert call("f: li $v0, 10\nsyscall", returns=1) == ("failed", "The program ended (system call 10, line 2) instead of returning.", 2)
    assert call("f: li $v0, 1", returns=1) == ("failed", "It ran past its last instruction: is there a `jr $ra`?", 1)
    assert said(Challenge(SUM), SUM_LOOP + "jr $ra") == (
        "failed", "A program has nothing to return to with `jr $ra`: end it with the exit system call or after its last line.", 10)


def test_an_endless_loop():
    assert said(task({"output": ""}), "li $t0, 1\na: nop\nb a") == (
        "failed", "Still running after 20,000 instructions, going round lines 2 to 3.", 2)
    assert said(task({"output": ""}, stop_after=50), "a: b a") == ("failed", "Still running after 50 instructions, staying on line 1.", 1)
    exactly = "nop\n" * 50
    assert said(task({"output": ""}, stop_after=50), exactly)[0] == "passed"
    assert said(task({"output": ""}, stop_after=49), exactly)[0] == "failed"


def test_exceptions():
    status, message, line = said(task({"output": ""}), "nop\nlw $t0, 1($zero)")
    assert (status, line) == ("failed", 2) and "not aligned on word boundary 0x00000001" in message
    status, message, line = said(task({"output": ""}), "nop\njr $zero")
    assert (status, line) == ("failed", 2) and message == "Line 2: invalid program counter value: 0x00000000."


def test_input_that_does_not_fit():
    assert said(task({"input": ["1"], "output": ""}), "li $v0, 5\nsyscall\nli $v0, 5\nsyscall") == (
        "failed", "Line 4 asks for more input than the test types (1 line).", 4)
    status, message, line = said(task({"input": ["one"], "output": ""}), "li $v0, 5\nsyscall")
    assert (status, line) == ("failed", 2) and message.startswith("Line 2 does not take 'one', which the test types. ")
    assert said(task({"input": ["1", "2"], "output": ""}), "nop")[0] == "passed"       # lines that nobody reads


def test_output_that_differs():
    def printed(text, want):
        data = ".data\nx: .asciiz " + '"' + text.replace("\n", "\\n") + '"' + "\n.text\nla $a0, x\nli $v0, 4\nsyscall"
        return said(task({"output": want}), data)[:2]

    assert printed("a \nb\n\n", "a\nb")[0] == printed("a\nb", "a\nb  \n")[0] == "passed"
    assert printed("a\nc", "a\nb") == ("failed", 'Line 2 of the output is "c", expected "b".')
    assert printed("a", "a\nb") == ("failed", 'The output ends before line 2, which should be "b".')
    assert printed("a\nb", "a") == ("failed", 'The output has a line too many: "b".')
    assert printed("", "a") == ("failed", "It printed nothing.")
    endless = ".data\nx: .asciiz \"" + "x" * 60 + "\"\n.text\na: la $a0, x\nli $v0, 4\nsyscall\nb a"
    status, message, line = said(task({"output": "a"}), endless)
    assert status == "failed" and message == "It has printed more than 100,000 characters, the last ones on line 6." and line == 6


def test_programs_that_cannot_run():
    status, message, line = said(Challenge(SUM), "nop\nadd $t0, $t1")
    assert (status, line) == ("not-built", 2) and message
    assert check(Challenge(SUM), "foo")["costs"] is None
    assert call("g: jr $ra", returns=1) == ("not-built", "The tests call `f`: your program needs that label.", None)
    assert call("nop\nf:", returns=1) == ("not-built", "The tests call `f`, but there is no instruction at that label yet.", None)
    assert call(".data\nf: .word 1\n.text\nnop", returns=1)[0] == "not-built"


def test_goals():
    numbers = list(range(1, 41))
    challenge = task({"data": {"x": numbers}, "args": ["@x", 40], "returns": 820}, {"args": [0, 0], "returns": 0}, routine="f",
                     timing={"forwarding": True}, goal=[{"name": "fast", "test": "test 0", "cycles": 250, "stalls": 0}])
    slow = "f: move $v0, $zero\nblez $a1, done\nnext: lw $t0, 0($a0)\naddu $v0, $v0, $t0\naddiu $a0, $a0, 4\naddiu $a1, $a1, -1\nbgtz $a1, next\ndone: jr $ra"
    result = check(challenge, slow)
    assert (result["status"], result["line"]) == ("goal-missed", 7)
    assert re.fullmatch(r"3\d\d cycles, at most 250\. Most were lost on line 7 \(\d+\) and line 4 \(40\)\.", result["message"])
    assert [(g["name"], g["what"], g["met"], g["limit"]) for g in result["goals"]] == [("fast", "cycles", False, 250), ("fast", "stalls", False, 0)]
    assert check(challenge, slow, 1)["status"] == "passed" and check(challenge, slow, 1)["goals"] == []
    # A line that runs seldom and waits each time, beside many that run often
    busy = "li $t0, 99\na: " + "nop\n" * 12 + "addiu $t0, $t0, -1\nnop\nnop\nbgtz $t0, a\nli $t0, 200\nb: lw $t1, 0($sp)\naddu $t2, $t1, $t1\naddiu $t0, $t0, -1\nbgtz $t0, b"
    worst = said(task({"output": ""}, timing={"predictor": "2bit"}, goal=[{"name": "g", "test": "test 0", "cycles": 1}]), busy)
    assert worst[1].endswith("Most were lost on line 22 (202) and line 20 (200).") and worst[2] == 22
    short = task({"output": ""}, goal=[{"name": "short", "test": "test 0", "instructions": 1}])
    assert said(short, "nop") == ("passed", None, None)
    assert said(short, "nop\nnop") == ("goal-missed", "2 instructions, at most 1.", None)


def test_the_machine_is_the_one_of_the_challenge():
    source = "lw $t0, 0($a0)\naddu $s0, $t0, $t0"
    test = {"data": {"x": [2]}, "registers": {"$a0": "@x"}, "registers_after": {"$s0": 4}}
    plain, slow = task(test), task(test, timing={"l1d": {"miss_penalty": 20}})
    assert check(slow, source)["costs"]["cycles"] == check(plain, source)["costs"]["cycles"] + 20
    assert slow.timing["l1d"]["size"] == 4096 and plain.timing is None


def test_a_test_can_be_loaded_into_any_machine():
    """To step through it: the machine keeps its configuration and its breakpoints, and is at the first instruction."""
    machine = ISA.machine()
    machine.breakpoints = {0x00400004}
    program = Program(Challenge(SUM), SUM_LOOP)
    program.load(0, machine)
    assert machine.state == "loaded" and machine.breakpoints == {0x00400004}
    machine.run()
    assert (machine.state, machine.pc) == ("paused", 0x00400004)
    machine.run()
    assert machine.state == "finished" and machine.registers[16] == 4


# --- What the reader refuses -----------------------------------------------------------------------------

def broken(change):
    data = copy.deepcopy(SUM)
    data["solution"] = [dict(s) for s in data["solution"]]
    change(data)
    with pytest.raises(ChallengeError) as e:
        Challenge(data)
    return str(e.value)


@pytest.mark.parametrize("key, value, message", [
    ("format", 2, "format: only 1 is known here"),
    ("id", "Sum", "id: must be lower-case words"),
    ("id", "a--b", "id: must be lower-case words"),
    ("version", 0, "version: must be a whole number from 1"),
    ("version", True, "version: must be a whole number from 1"),
    ("isa", "rv32i", "isa: must be mips32"),
    ("title", " ", "title: must be a text that is not empty"),
    ("brief", "Use `$a0.\n\nAnd `$a1`.", "brief: a paragraph has a backquote without its partner"),
    ("hints", "one", "hints: must be a list of texts"),
    ("stop_after", 20001, "stop_after: must be a whole number from 1 to 20000"),
    ("timing", {"predictor": "magic"}, "timing: 'predictor' must be one of"),
    ("timing", {"colour": 1}, "timing: Unknown config key 'colour'"),
    ("test", [], "test: needs at least one [[test]]"),
    ("test", [{"name": "a", "output": ""}, {"name": "a", "output": ""}], "test: two are called 'a'"),
    ("solution", [], "solution: needs at least one [[solution]]"),
    ("solution", [{"name": "x", "file": "../x.s"}], "solution 'x': file must be a name like solution.s"),
    ("solution", [{"name": "x", "file": "x.s", "show": "always"}], "show can only be"),
    ("goal", [{"name": "g", "test": "no", "cycles": 1}], "goal 'g': there is no test 'no'"),
    ("goal", [{"name": "g", "test": "three numbers"}], "goal 'g': needs a limit: instructions, cycles, stalls"),
    ("goal", [{"name": "g", "test": "three numbers", "cycles": 9}], "needs [timing], the machine that they are counted on"),
    ("goal", [{"name": "g", "test": "three numbers", "cpi": 1}], "goal 'g': there is no key cpi"),
    ("points", 5, "the challenge: there is no key points"),
])
def test_bad_challenges(key, value, message):
    assert message in broken(lambda data: data.update({key: value}))


def test_the_start_of_a_challenge_in_one_file():
    assert task({"output": ""}, starter=".text\n").data["starter"] == ".text\n"
    assert broken(lambda data: data.update(starter=" ")) == "starter: must be a text that is not empty"


def test_the_text_of_a_file():
    pytest.importorskip("tomllib")
    assert parse('a = 1\r\n[[b]]\nc = "é"') == {"a": 1, "b": [{"c": "é"}]}
    with pytest.raises(ChallengeError, match="line 2"):
        parse("a = 1\nb = \nc = 2")
    for table in ("{ numbers = [1],\n  more = 2 }", "{\n  numbers = [1] }", "{ numbers = [1]\n}"):
        with pytest.raises(ChallengeError, match=r"write data.numbers = \[...\] instead"):
            parse(f"a = 1\r\ndata = {table}")


def test_keys_that_must_be_there():
    for key in ("format", "id", "version", "isa", "title", "topic", "level", "teaches", "brief", "test"):
        assert broken(lambda data: data.pop(key)) == f"the challenge: {key} must be there"


@pytest.mark.parametrize("changes, message", [
    ({"registers_after": None}, "compares nothing"),
    ({"args": [1]}, "with no routine it cannot have args"),
    ({"returns": 1}, "with no routine it cannot have returns"),
    ({"colour": 1}, "there is no key colour"),
    ({"hidden": "yes"}, "hidden must be true or false"),
    ({"registers": {"$a9": 1}}, "there is no general register '$a9'"),
    ({"registers": {"$zero": 1}}, "$zero is set by the simulator"),
    ({"registers": {"$sp": 1}}, "$sp is set by the simulator"),
    ({"registers": {"$a0": "@nothing"}}, "there is no block 'nothing' in data"),
    ({"registers": {"$a0": "numbers"}}, "'numbers' is no address"),
    ({"registers": {"$a0": "@numbers+13"}}, "is behind the end of the block"),
    ({"registers": {"$a0": 1 << 32}}, "must be a number of 32 bits or an address"),
    ({"registers": {"$a0": 1.5}}, "must be a number of 32 bits or an address"),
    ({"registers": {}}, "registers must be a table that is not empty"),
    ({"registers_after": {"$v0": 1}}, "$v0 cannot hold a result"),
    ({"registers_after": {"$a0": 1}}, "$a0 cannot hold a result"),
    ({"data": {"numbers": []}}, "an empty list has no address"),
    ({"data": {"numbers": [3], "9": [1]}}, "a block cannot be called '9'"),
    ({"data": {"numbers": "caf\u00e9"}}, "can only have ASCII characters"),
    ({"data": {"numbers": {"bytes": [256]}}}, "bytes must be a list of numbers from -128 to 255"),
    ({"data": {"numbers": {"space": 0}}}, "must be a whole number from 1 to 65536"),
    ({"data": {"numbers": 5}}, "must be a list of words, a text or { bytes = \u2026 } or { space = \u2026 }"),
    ({"data_after": {"other": [1]}}, "data_after names 'other', which is not in data"),
    ({"data_after": {"numbers": [1, 2, 3, 4]}}, "data_after.numbers is longer than the block"),
    ({"data_after": {"numbers": {"space": 4}}}, "must be a list of words, a text or { bytes = \u2026 }"),
    ({"labels_after": {"n": ["@none"]}}, "there is no block 'none'"),
    ({"input": ["a\nb"]}, "one for each line"),
    ({"output": 5}, "output must be a text"),
])
def test_bad_tests(changes, message):
    def change(data):
        for key, value in changes.items():
            data["test"][0].pop(key, None)
            if value is not None:
                data["test"][0][key] = value
    found = broken(change)
    assert found.startswith("test 'three numbers'") and message in found


@pytest.mark.parametrize("test, message", [
    ({"registers": {"$a0": 1}, "returns": 1}, "with routine it cannot have registers"),
    ({"registers_after": {"$t0": 1}}, "with routine it cannot have registers_after"),
    ({"args": [1, 2, 3, 4, 5], "returns": 1}, "args must be a list of at most 4 values"),
    ({"args": ["@x"], "returns": 1}, "there is no block 'x'"),
])
def test_bad_tests_of_a_routine(test, message):
    with pytest.raises(ChallengeError, match=re.escape(message)):
        task(test, routine="f")


# --- The specification -----------------------------------------------------------------------------------

def test_the_examples_in_the_specification():
    """Each challenge in it is read, and passes with the program that follows it."""
    tomllib = pytest.importorskip("tomllib")
    blocks = re.findall(r"^```(toml|asm)\n(.*?)^```$", SPEC.read_text(encoding="utf-8"), re.S | re.M)
    examples = [(Challenge(tomllib.loads(a[1])), b[1]) for a, b in zip(blocks, blocks[1:]) if a[0] == "toml" and b[0] == "asm" and "starter" not in a[1]]
    own, = [Challenge(tomllib.loads(source)) for kind, source in blocks if kind == "toml" and "starter" in source]
    assert said(own, own.data["starter"] + "addu $s0, $a0, $a0")[0] == "passed" and said(own, own.data["starter"])[0] == "failed"
    assert len(examples) == 2
    for challenge, source in examples:
        program = Program(challenge, source)
        assert [program.check(n)["status"] for n in range(len(challenge.tests))] == ["passed"] * len(challenge.tests)


def test_the_specification_has_every_key_and_limit():
    from backend import challenge
    text = SPEC.read_text(encoding="utf-8")
    for key in challenge.REQUIRED | challenge.OPTIONAL | challenge.TEST_KEYS | set(challenge.GOALS):
        assert f"`{key}`" in text or f"`[{key}]`" in text or f"`[[{key}]]`" in text, key
    assert f"{STOP_AFTER:,}" in text and f"{challenge.OUTPUT_LIMIT:,}" in text and f"{challenge.GAP} bytes" in text
