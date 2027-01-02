# backend/challenge.py
"""Challenges: tasks whose solutions the simulator checks (docs/spec/challenge-v1.md).

    challenge = Challenge(parse(text))      # the text of a challenge.toml; raises ChallengeError if it breaks a rule
    program = Program(challenge, source)
    for n in range(len(challenge.tests)):
        result = program.check(n)           # a dict: status, message, line, expected, actual, costs, goals

Each check runs on a machine of its own, so it changes nothing else. The same program always gets the same answer: a
check counts instructions and not seconds, and random numbers and the time start from fixed values.
"""
import re
from collections import deque

from backend.isa import MODULES, module
from backend.timing_model import ConfigError, default_config, merge_config
from backend.tracer import Clock

FORMAT = 1
STOP_AFTER = 20000              # instructions after which a test is stopped; a challenge can only ask for fewer
GAP = 64                        # bytes before and behind each block that no program may touch
SEED, TIME = 0, 0               # what random numbers and the clock start from
OUTPUT_LIMIT = 100_000          # characters that a test may print
LOOP = 1000                     # so many last instructions show which lines an endless loop goes round
FILLER, UNKNOWN_BYTE = 0x5A, 0xAA   # what is in the gaps, and in a block of which only the size is given
MAX_SPACE = 65536
MASK32 = 0xFFFFFFFF

GOALS = ("instructions", "cycles", "stalls")
ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
_FILE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\.s")
_BLOCK = re.compile(r"[A-Za-z][A-Za-z0-9_-]*")
_ADDRESS = re.compile(rf"@({_BLOCK.pattern})(?:\+([0-9]+))?")

REQUIRED = {"format", "id", "version", "isa", "title", "topic", "level", "teaches", "brief", "test"}
OPTIONAL = {"hints", "guide", "routine", "stop_after", "timing", "goal", "solution", "starter"}
TEST_KEYS = {"name", "hidden", "data", "labels", "registers", "args", "input",
             "returns", "registers_after", "data_after", "labels_after", "output"}
RESULTS = ("returns", "registers_after", "data_after", "labels_after", "output")


class ChallengeError(ValueError):
    """A challenge that breaks a rule of the format. The message says where, in words for its author."""


class NotBuilt(Exception):
    """A program that no test can run; args are the message and the line."""


class _Failed(Exception):
    """What is wrong with a program: the message, the line it is about, and the two values where two are compared."""

    def __init__(self, message, line=None, expected=None, actual=None):
        super().__init__(message)
        self.message, self.line, self.expected, self.actual = message, line, expected, actual


def wrong_value(register):
    """What a register holds that the test does not set, so that no program counts on a 0."""
    return 0xBAD << 20 | register << 8 | register


def _in_words(items):
    items = [str(x) for x in items]
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} and {items[-1]}"


# --- Reading ---------------------------------------------------------------------------------------------

def _require(condition, where, message):
    if not condition:
        raise ChallengeError(f"{where}: {message}")


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _keys(where, table, required, optional=()):
    _require(isinstance(table, dict), where, "must be a table")
    missing, unknown = sorted(set(required) - set(table)), sorted(set(table) - set(required) - set(optional))
    _require(not missing, where, f"{_in_words(missing)} must be there" if missing else "")
    _require(not unknown, where, f"there is no key {_in_words(unknown)}" if unknown else "")


def _text(where, value):
    _require(isinstance(value, str) and value.strip(), where, "must be a text that is not empty")


def _texts(where, value):
    _require(isinstance(value, list) and value, where, "must be a list of texts")
    for item in value:
        _text(where, item)


def _whole(where, value, low, high):
    _require(_is_int(value) and low <= value <= high, where, f"must be a whole number from {low} to {high}")


def parse(text):
    """What the text of a TOML file says. Raises ChallengeError if it is no TOML."""
    try:
        import tomllib
    except ImportError:             # only the development server runs with an older Python
        raise ChallengeError("reading a challenge needs Python 3.11 or later") from None
    try:
        return tomllib.loads(text)
    except tomllib.TOMLDecodeError as e:
        at = re.search(r"at line ([0-9]+)", str(e))
        line = text.split("\n")[int(at[1]) - 1] if at else ""
        broken = "inline table" in str(e).lower() or line.count("{") > line.count("}")
        hint = " A table in { } has to stand on one line: write data.numbers = [...] instead." if broken else ""
        raise ChallengeError(f"{e}.{hint}") from None


class Challenge:
    """A checked challenge.toml, as a dict or as the page sends it."""

    def __init__(self, data):
        _keys("the challenge", data, REQUIRED, OPTIONAL)
        _require(data["format"] == FORMAT and _is_int(data["format"]), "format", f"only {FORMAT} is known here")
        _require(isinstance(data["id"], str) and ID.fullmatch(data["id"]), "id",
                 "must be lower-case words of letters and digits, joined by -")
        _whole("version", data["version"], 1, MASK32)
        _require(data["isa"] in MODULES, "isa", f"must be {' or '.join(MODULES)}")
        for key in ("title", "topic", "level", "teaches", "brief"):
            _text(key, data[key])
        for paragraph in re.split(r"\n\s*\n", data["brief"]):
            _require(paragraph.count("`") % 2 == 0, "brief", "a paragraph has a backquote without its partner")
        if "hints" in data:
            _texts("hints", data["hints"])
        for key in ("guide", "routine", "starter"):
            if key in data:
                _text(key, data[key])
        _whole("stop_after", data.get("stop_after", STOP_AFTER), 1, STOP_AFTER)

        self.data, self.id = data, data["id"]
        self.isa = module(data["isa"])
        self.routine = data.get("routine")
        self.stop_after = data.get("stop_after", STOP_AFTER)
        self._read_registers()
        self.timing = None          # the whole configuration, or None if the challenge does not set one
        if "timing" in data:
            _require(isinstance(data["timing"], dict), "timing", "must be a table")
            try:
                self.timing = merge_config(default_config(), data["timing"])
            except ConfigError as e:
                raise ChallengeError(f"timing: {e}") from None

        self.tests = self._list("test", data["test"])
        for test in self.tests:
            self._read_test(f"test {test['name']!r}", test)
        self.goals = self._list("goal", data["goal"]) if "goal" in data else []
        for goal in self.goals:
            self._read_goal(f"goal {goal['name']!r}", goal)
        # The number of the test whose costs are shown: that of the first goal, or else the first
        self.measured = [t["name"] for t in self.tests].index(self.goals[0]["test"]) if self.goals else 0
        # One is required of a challenge that is published, which tools/challenges.py sees to, but not to grade with
        self.solutions = self._list("solution", data["solution"]) if "solution" in data else []
        for solution in self.solutions:
            where = f"solution {solution['name']!r}"
            _keys(where, solution, ("name", "file"), ("about", "show"))
            _require(isinstance(solution["file"], str) and _FILE.fullmatch(solution["file"]), where,
                     "file must be a name like solution.s")
            if "about" in solution:
                _text(f"{where}, about", solution["about"])
            _require(solution.get("show", "never") == "never", where, 'show can only be "never"')

    def _read_registers(self):
        gpr = self.isa.registers["gpr"]
        self.names, self.zero = gpr["names"], gpr["zero"]
        self.numbers = {name: number for number, name in self.names.items()}
        self.calls, self.pointers = gpr["calls"], gpr["pointers"]
        _require(self.calls is not None, "isa", f"the data of {self.isa.name} do not say how a routine is called")
        environment = self.isa.environment
        ending = [environment["syscall_number"], *(r for s in environment["syscalls"] if s["ends"] for r in s["reads"])]
        self.syscall_number = int(environment["syscall_number"].partition(".")[2])
        # Registers that a program overwrites when it ends with a system call
        self.ending = {int(r.partition(".")[2]) for r in ending if r.startswith("gpr.")}

    @staticmethod
    def _list(key, tables):
        _require(isinstance(tables, list) and tables, key, f"needs at least one [[{key}]]")
        names = set()
        for table in tables:
            _require(isinstance(table, dict) and "name" in table, key, "each needs a name")
            _text(f"the name of a {key}", table["name"])
            _require(table["name"] not in names, key, f"two are called {table['name']!r}")
            names.add(table["name"])
        return tables

    def _read_goal(self, where, goal):
        _keys(where, goal, ("name", "test"), GOALS)
        _require(goal["test"] in [t["name"] for t in self.tests], where, f"there is no test {goal['test']!r}")
        limits = [key for key in GOALS if key in goal]
        _require(limits, where, f"needs a limit: {', '.join(GOALS)}")
        for key in limits:
            _whole(f"{where}, {key}", goal[key], 0, MASK32)
        _require(self.timing is not None or limits == ["instructions"], where,
                 "a limit on cycles or stalls needs [timing], the machine that they are counted on")

    def _read_test(self, where, test):
        _keys(where, test, ("name",), TEST_KEYS)
        _require(isinstance(test.get("hidden", False), bool), where, "hidden must be true or false")
        _require(any(key in test for key in RESULTS), where, f"compares nothing: it needs one of {', '.join(RESULTS)}")
        allowed, only = (("args", "returns"), "routine") if self.routine else (("registers", "registers_after"), "no routine")
        for key in ("args", "returns", "registers", "registers_after"):
            _require(key not in test or key in allowed, where, f"with {only} it cannot have {key}")
        for key in ("data", "labels", "registers", "registers_after", "data_after", "labels_after"):
            _require(isinstance(test.get(key, {}), dict) and test.get(key, True), where, f"{key} must be a table that is not empty")

        blocks = {}
        for name, value in test.get("data", {}).items():
            _require(_BLOCK.fullmatch(name), where, f"a block cannot be called {name!r}")
            blocks[name] = self._size(f"{where}, data.{name}", value, space=True)
        for name, value in test.get("data_after", {}).items():
            _require(name in blocks, where, f"data_after names {name!r}, which is not in data")
            _require(self._size(f"{where}, data_after.{name}", value) <= blocks[name], where, f"data_after.{name} is longer than the block")
        for key in ("labels", "labels_after"):
            for name, value in test.get(key, {}).items():
                if not _is_int(value):
                    self._size(f"{where}, {key}.{name}", value)
        for key in ("data", "labels", "data_after", "labels_after"):
            for name, value in test.get(key, {}).items():
                for item in value if isinstance(value, list) else [value] if _is_int(value) else []:
                    self._word(f"{where}, {key}.{name}", item, blocks)

        for key, refused, why in (
                ("registers", {self.zero, self.pointers["stack"], self.calls["link"]}, "is set by the simulator"),
                ("registers_after", {self.zero, *self.ending}, "cannot hold a result: a program that ends with a system call overwrites it")):
            for name, value in test.get(key, {}).items():
                _require(name in self.numbers, f"{where}, {key}", f"there is no general register {name!r}")
                _require(self.numbers[name] not in refused, f"{where}, {key}", f"{name} {why}")
                self._word(f"{where}, {key}.{name}", value, blocks)
        args = test.get("args", [])
        _require(isinstance(args, list) and len(args) <= len(self.calls["arguments"]), where,
                 f"args must be a list of at most {len(self.calls['arguments'])} values")
        for value in args:
            self._word(f"{where}, args", value, blocks)
        if "returns" in test:
            self._word(f"{where}, returns", test["returns"], blocks)
        lines = test.get("input", [])
        _require(isinstance(lines, list) and all(isinstance(x, str) and "\n" not in x and "\r" not in x for x in lines), where,
                 "input must be a list of texts, one for each line")
        _require(isinstance(test.get("output", ""), str), where, "output must be a text")

    @staticmethod
    def _size(where, value, space=False):
        """How many bytes a value of data or labels takes."""
        if isinstance(value, str):
            _require(value.isascii() and "\0" not in value, where, "a text can only have ASCII characters, and no zero")
            return len(value) + 1
        if isinstance(value, list):
            _require(value, where, "an empty list has no address; give it a word that must not be used")
            return 4 * len(value)
        kinds = ("bytes", "space") if space else ("bytes",)
        _require(isinstance(value, dict) and len(value) == 1 and next(iter(value)) in kinds, where,
                 f"must be a list of words, a text or {' or '.join(f'{{ {k} = … }}' for k in kinds)}")
        if "space" in value:
            _whole(f"{where}, space", value["space"], 1, MAX_SPACE)
            return value["space"]
        items = value["bytes"]
        _require(isinstance(items, list) and items and all(_is_int(b) and -128 <= b <= 255 for b in items), where,
                 "bytes must be a list of numbers from -128 to 255")
        return len(items)

    @staticmethod
    def _word(where, value, blocks):
        if isinstance(value, str):
            m = _ADDRESS.fullmatch(value)
            _require(m, where, f'{value!r} is no address: write "@block" or "@block+8"')
            _require(m[1] in blocks, where, f"there is no block {m[1]!r} in data")
            _require(int(m[2] or 0) <= blocks[m[1]], where, f"{value!r} is behind the end of the block")
        else:
            _require(_is_int(value) and -(1 << 31) <= value <= MASK32, where, "must be a number of 32 bits or an address")


# --- Running ---------------------------------------------------------------------------------------------

class _Run:
    """A test that is set up: where its blocks are and what memory and registers began with."""

    def __init__(self, places, image, base, registers):
        self.places, self.image, self.base, self.registers = places, image, base, registers
        self.wrote = {}         # register number -> line that wrote it last
        self.stored = {}        # address of a byte -> line that wrote it last
        self.lines = deque(maxlen=LOOP)
        self.output, self.count = [], 0
        self.waiting = []       # the addresses that calls return to, the latest last
        self.called = None      # the line of the call that wrote the link register last, or None if something else did


class Program:
    """A learner's program, assembled once for all tests of a challenge."""

    def __init__(self, challenge, source):
        self.challenge, self.isa = challenge, challenge.isa
        self.built = self.isa.assembler().assemble(source)
        self.labels = self.built["symbols"]
        self._words = [w["hex"] for w in self.built["machine_code"]]
        environment = self.isa.environment
        self._start = environment["start"]
        self._return = int(self.isa.assembler().assemble(challenge.calls["return"])["machine_code"][0]["hex"], 16)
        # Where a routine returns to: the last word where instructions can be, and no program is that long
        text = next(s for s in environment["segments"] if "fetch" in s["access"] and s["first"] <= self._start["text"] <= s["last"])
        self.back = text["last"] & ~3

    def append(self, source):
        """Adds instructions behind the last one, where a program goes on that does not end before."""
        built = self.isa.assembler().assemble(source)
        if built["errors"]:
            raise ValueError(built["errors"][0]["message"])
        self._words += [w["hex"] for w in built["machine_code"]]

    def check(self, n):
        """Runs test n on a machine of its own. What TestResult in frontend/src/lib/engine/types.ts describes."""
        challenge, test = self.challenge, self.challenge.tests[n]
        machine, run, costs, goals = self.isa.machine(), None, None, []
        machine.config = challenge.timing or default_config()
        status, failure = "passed", None
        try:
            run = self.load(n, machine)
            try:
                self._execute(machine, test, run)
                self._compare(machine, test, run)
            finally:
                stats = machine.timing.stats_view()
                costs = {key: stats[key] for key in GOALS}
            goals = [{"name": g["name"], "what": what, "have": costs[what], "limit": g[what], "met": costs[what] <= g[what]}
                     for g in challenge.goals if g["test"] == test["name"] for what in GOALS if what in g]
            missed = next((g for g in goals if not g["met"]), None)
            if missed:
                status, failure = "goal-missed", self._missed(missed, machine.timing.hot)
        except NotBuilt as e:
            status, failure = "not-built", _Failed(*e.args)
        except _Failed as e:
            status, failure = "failed", e
        return {"status": status, "message": failure and failure.message, "line": failure and failure.line,
                "expected": failure and failure.expected, "actual": failure and failure.actual, "costs": costs, "goals": goals}

    def load(self, n, machine):
        """Loads test n into a machine, ready for its first instruction. The machine keeps its timing configuration. Raises
        NotBuilt if the program cannot run the test; the machine is then as it was."""
        challenge, test = self.challenge, self.challenge.tests[n]
        if self.built["errors"]:
            first = self.built["errors"][0]
            raise NotBuilt(first["message"], first.get("line") or None)
        entry = self.built["entry_point"]
        if challenge.routine:
            entry = self.labels.get(challenge.routine)
            if entry is None:
                raise NotBuilt(f"The tests call `{challenge.routine}`: your program needs that label.", None)
            if not 0 <= entry - self._start["text"] < 4 * len(self._words):
                raise NotBuilt(f"The tests call `{challenge.routine}`, but there is no instruction at that label yet.", None)

        base, image = self._start["data"], bytearray.fromhex(self.built["data_segment"])
        own, places, end = len(image), {}, 0
        for name, value in test.get("data", {}).items():
            first = -(-max(own + GAP, end + GAP) // GAP) * GAP
            places[name] = (base + first, challenge._size(name, value, space=True))
            end = first + places[name][1]
        if base + end + GAP > self._start["heap"]:
            raise NotBuilt("The program's own data leave no room for the data of the test.", None)
        if places:
            begin = min(a for a, _ in places.values()) - base - GAP
            image += bytes(begin - own) + bytes([FILLER]) * (end + GAP - begin)
        run = _Run(places, image, base, {})
        for name, value in test.get("data", {}).items():
            self._fill(run, places[name][0], self._encode(value, places))
        for name, value in test.get("labels", {}).items():
            data = self._encode(value, places)
            self._fill(run, self._own_label(name, len(data), own), data)
        for name, value in test.get("labels_after", {}).items():
            self._own_label(name, len(self._encode(value, places)), own)

        spec = self.isa.registers["gpr"]
        registers = {r: wrong_value(r) for r in spec["names"] if r != spec["zero"] and r not in spec["pointers"].values()}
        registers[challenge.calls["link"]] = self.back
        registers.update(zip(challenge.calls["arguments"], (self._number(x, places) for x in test.get("args", []))))
        registers.update((challenge.numbers[name], self._number(x, places)) for name, x in test.get("registers", {}).items())
        machine.seed, machine.clock = SEED, Clock(TIME)
        machine.load_program(self._words, image.hex(), entry_point=entry, registers=registers)
        run.registers = self._registers(machine)
        run.waiting = [self.back] if challenge.routine else []
        return run

    def _own_label(self, name, size, own):
        """The address of a label in the program's own data that has room for so many bytes, before the next label."""
        address = self.labels.get(name)
        if address is None:
            raise NotBuilt(f"The tests use `{name}`: your program needs that label in its data.", None)
        end = min([a for a in self.labels.values() if a > address] + [self._start["data"] + own])
        if address < self._start["data"] or end - address < size:
            raise NotBuilt(f"The tests need {size} bytes at `{name}`, in the data of your program.", None)
        return address

    @staticmethod
    def _fill(run, address, data):
        run.image[address - run.base:address - run.base + len(data)] = data

    @staticmethod
    def _number(value, places):
        if isinstance(value, str):
            m = _ADDRESS.fullmatch(value)
            return places[m[1]][0] + int(m[2] or 0)
        return value & MASK32

    def _encode(self, value, places):
        if isinstance(value, str):
            return value.encode("ascii") + b"\0"
        if isinstance(value, dict):
            return bytes(b & 0xFF for b in value["bytes"]) if "bytes" in value else bytes([UNKNOWN_BYTE]) * value["space"]
        return b"".join(self._number(x, places).to_bytes(4, "little") for x in (value if isinstance(value, list) else [value]))

    def _line(self, address):
        return self.built["address_map"].get(address)

    @staticmethod
    def _registers(machine):
        return dict(machine.start_registers()["gpr"])

    def _name(self, register):
        return f"`{self.challenge.names[register]}`"

    # --- While it runs ---

    def _execute(self, machine, test, run):
        """Runs the program to its end, and raises _Failed if it does on the way what no program may."""
        lines, typed, printed = test.get("input", []), 0, 0
        while machine.state in ("loaded", "paused", "input_wait"):
            if machine.state == "input_wait":
                line = self._line(machine.pc)
                if typed == len(lines):
                    raise _Failed(f"Line {line} asks for more input than the test types ({typed} {'line' if typed == 1 else 'lines'}).", line)
                if not machine.provide_input(lines[typed]):
                    raise _Failed(f"Line {line} does not take {lines[typed]!r}, which the test types. {machine.error_message or ''}".strip(), line)
                typed += 1
            else:
                machine.retire_next()
            record = machine.retired
            if record is None or machine.state == "input_wait":
                continue
            line = self._line(record.pc)
            if record.trap is not None:
                raise self._exception(machine, record, line, run)
            run.count += 1
            run.lines.append(line)
            if run.count > self.challenge.stop_after:
                raise self._endless(run)
            for register, _ in record.gpr:
                run.wrote[register] = line
            self._follow_calls(record, line, run)
            self._watch(record, line, run)
            out = (record.env or {}).get("out")
            if out:
                run.output.append(out)
                printed += len(out)
                if printed > OUTPUT_LIMIT:
                    raise _Failed(f"It has printed more than {OUTPUT_LIMIT:,} characters, the last ones on line {line}.", line)
        self._ended(machine, run)

    def _follow_calls(self, record, line, run):
        """Finds a return that goes back behind an earlier call, because nothing kept the address that the call replaced."""
        link = self.challenge.calls["link"]
        if any(register == link for register, _ in record.gpr):
            jumps = record.next_pc != record.pc + 4
            run.called = line if jumps else None
            if jumps:
                run.waiting.append(record.pc + 4)
        elif record.insn == self._return:
            name, returning = self._name(link), f"`{self.challenge.calls['return']}`"
            if run.waiting and run.waiting[-1] == record.next_pc:
                run.waiting.pop()
            elif run.called and run.waiting:
                raise _Failed(f"Line {line} does not return to the caller, because the call on line {run.called} changed {name}. "
                              f"Save {name} before a call, and load it again before {returning}.", line)
            elif run.called:
                raise _Failed(f"No call is waiting for the {returning} on line {line}: the program has run on into a routine, or "
                              "returns itself. End it with the exit system call before that.", line)

    def _watch(self, record, line, run):
        """Looks at the memory that an instruction used."""
        uses = [] if record.mem is None else [(record.mem[0], record.mem[1], record.mem[2])]
        uses += [(address, len(data), True) for address, data in (record.env or {}).get("mem", ()) if data]
        for address, size, write in uses:
            if write:
                run.stored.update(dict.fromkeys(range(address, address + size), line))
                if self.challenge.routine:
                    self._watch_stack(address, size, line, run)
            if run.places:
                self._watch_blocks(address, size, write, line, run)

    def _watch_stack(self, address, size, line, run):
        pointer = self.challenge.pointers["stack"]
        given = run.registers[pointer]
        last = next(s["last"] for s in self.isa.environment["segments"] if s["first"] <= given <= s["last"])
        if given < address + size and address <= last:
            raise _Failed(f"Line {line} writes over the stack of the program that called: make room by lowering "
                          f"{self._name(pointer)} first.", line)

    def _watch_blocks(self, address, size, write, line, run):
        if not min(a for a, _ in run.places.values()) - GAP < address + size or address >= max(a + n for a, n in run.places.values()) + GAP:
            return
        end = address + size
        for first, length in run.places.values():
            # Whoever reads words reads the whole last one
            if first <= address and end <= first + (length if write else (length + 3) & ~3):
                return
        name, (first, length) = min(run.places.items(), key=lambda p: max(p[1][0] - address, address - (p[1][0] + p[1][1]), 0))
        where = "before the start" if address < first else "behind the end"
        raise _Failed(f"Line {line} {'writes to' if write else 'reads'} memory {where} of `{name}`.", line)

    def _exception(self, machine, record, line, run):
        if record.insn is None:         # no instruction there: what led to it is the last one that ran
            line = run.lines[-1] if run.lines else None
        cause = next((c["text"] for c in self.isa.environment["exception_causes"] if c["code"] == record.trap), "an exception")
        message = (machine.error_message or cause).rstrip(".")
        return _Failed(f"Line {line}: {message}." if line else f"{message}.", line)

    def _endless(self, run):
        lines = [x for x in run.lines if x]
        first, last = min(lines), max(lines)
        where = f"staying on line {first}" if first == last else f"going round lines {first} to {last}"
        return _Failed(f"Still running after {self.challenge.stop_after:,} instructions, {where}.", first)

    def _ended(self, machine, run):
        challenge, returned = self.challenge, machine.pc == self.back
        returning = f"`{challenge.calls['return']}`"
        if machine.state == "error":
            raise _Failed(machine.error_message or "The simulator stopped with an error.", run.lines[-1] if run.lines else None)
        if challenge.routine and not returned:
            line = run.lines[-1] if run.lines else None
            if self._line(machine.pc) is not None:      # it stands on the system call that ended it
                number = self._registers(machine).get(challenge.syscall_number, 0)
                raise _Failed(f"The program ended (system call {number}, line {line}) instead of returning.", line)
            raise _Failed(f"It ran past its last instruction: is there a {returning}?", line)
        if not challenge.routine and returned:
            raise _Failed(f"A program has nothing to return to with {returning}: end it with the exit system call or after its last line.",
                          run.lines[-1])

    # --- After it ---

    def _compare(self, machine, test, run):
        challenge, now = self.challenge, self._registers(machine)
        expected = {challenge.numbers[name]: value for name, value in test.get("registers_after", {}).items()}
        if "returns" in test:
            expected[challenge.calls["results"][0]] = test["returns"]
        for register, value in expected.items():
            self._compare_register(register, now.get(register, 0), value, run)
        if challenge.routine:
            given_back = [*challenge.calls["saved"], *challenge.pointers.values()]
            for register in dict.fromkeys(given_back):
                if now.get(register, 0) != run.registers.get(register, 0):
                    line = run.wrote.get(register)
                    raise _Failed(f"{self._name(register)} was not given back as it was. Line {line} changed it last.", line)
        for name, (address, size) in run.places.items():
            before = bytes(run.image[address - run.base:address - run.base + size])
            self._compare_memory(machine, run, name, address, before, test.get("data_after", {}).get(name), test["data"][name])
        for name, value in test.get("labels_after", {}).items():
            self._compare_memory(machine, run, name, self.labels[name], b"", value, value)
        if "output" in test:
            self._compare_output("".join(run.output), test["output"])

    def _shown(self, number, like, run):
        """A word as the message has it: like the expected value, an address as a place in a block."""
        if isinstance(like, str):
            for name, (first, size) in run.places.items():
                if first <= number <= first + size:
                    return f"@{name}" + (f"+{number - first}" if number > first else "")
            return f"0x{number:08x}"
        if number >> 20 == 0xBAD:
            return f"0x{number:08x}"
        return str(number if number < 1 << 31 or like >= 1 << 31 else number - (1 << 32))

    def _compare_register(self, register, have, value, run):
        want = self._number(value, run.places)
        if have == want:
            return
        expected, actual, name = self._shown(want, value, run), self._shown(have, value, run), self._name(register)
        line = run.wrote.get(register)
        if line is None and run.registers.get(register) == wrong_value(register):
            raise _Failed(f"{name} was never set, expected {expected}.", None, expected)
        why = " It was worked out with a register that was never set." if have >> 20 == 0xBAD else ""
        raise _Failed(f"{name} is {actual}, expected {expected}.{why}", line, expected, actual)

    def _compare_memory(self, machine, run, name, address, before, value, first_value):
        """Compares what is at an address with a value, and what the value does not reach with `before`, which was there when
        the test began and was written as first_value."""
        want = b"" if value is None else self._encode(value, run.places)
        named, want = len(want), want + before[len(want):]
        first, words = machine.read_memory_window(address, (address % 4 + len(want) + 3) // 4)
        have = b"".join(w.to_bytes(4, "little") for w in words)[address - first:][:len(want)]
        if have == want:
            return
        at = next(i for i in range(len(want)) if have[i] != want[i])
        line = next((run.stored[address + i] for i in range(at, len(want)) if have[i] != want[i] and address + i in run.stored), None)
        rest = "" if at < named else " The task does not say that this changes, so it must stay as it was."
        if at < named and isinstance(value, str):
            text = have[:named].split(b"\0")[0].decode("latin-1")
            # Where the texts are the same as far as they go, the zero at the end is what is missing
            missing = " There is no zero at its end." if value and text.startswith(value) else ""
            # What nobody wrote as a text, such as the bytes before the program wrote any, cannot be read as one
            if missing or all(c in "\t\n\r" or " " <= c <= "~" for c in text):
                raise _Failed(f'`{name}` is "{text}", expected "{value}".{missing}', line, value, text)
        words = not isinstance(value if at < named else first_value, (dict, str))
        at, size = (at // 4 * 4, 4) if words else (at, 1)
        place = f"`{name}`" + (f"+{at}" if at else "")
        old, new = (int.from_bytes(x[at:at + size], "little") for x in (want, have))
        like = 0 if at >= named or isinstance(value, dict) else value[at // 4] if isinstance(value, list) else value
        expected, actual = (self._shown(x, like, run) if words else str(x) for x in (old, new))
        raise _Failed(f"The {'word' if words else 'byte'} at {place} is {actual}, expected {expected}.{rest}", line, expected, actual)

    @staticmethod
    def _compare_output(have, want):
        def tidy(text):
            return "\n".join(line.rstrip() for line in text.split("\n")).rstrip("\n")
        have, want = tidy(have), tidy(want)
        if have == want:
            return
        if not have:
            raise _Failed("It printed nothing.", None, want, have)
        a, b = have.split("\n"), want.split("\n")
        n = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
        if n == len(a):
            message = f'The output ends before line {n + 1}, which should be "{b[n]}".'
        elif n == len(b):
            message = f'The output has a line too many: "{a[n]}".'
        else:
            message = f'Line {n + 1} of the output is "{a[n]}", expected "{b[n]}".'
        raise _Failed(message, None, want, have)

    def _missed(self, goal, hot):
        message, line = f"{goal['have']:,} {goal['what']}, at most {goal['limit']:,}.", None
        if goal["what"] == "cycles":
            lost = {}
            for pc, (_, _, cycles) in hot.items():      # every cycle that was lost there, also after a branch
                lost[self._line(pc)] = lost.get(self._line(pc), 0) + cycles
            most = sorted((x for x in lost.items() if x[1]), key=lambda x: (-x[1], x[0]))[:2]
            if most:
                line = most[0][0]
                message += " Most were lost on " + _in_words(f"line {x} ({n:,})" for x, n in most) + "."
        return _Failed(message, line, str(goal["limit"]), str(goal["have"]))
