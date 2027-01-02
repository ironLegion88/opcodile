# backend/session.py
"""One user's assembler, disassembler and simulator, and the rules for driving them.

A session answers requests and runs programs in slices. It knows nothing about HTTP or any other
transport, and uses only the standard library, so the Flask server (app.py) and an engine inside the
browser give the same answers.

    status, body = session.request("load", {"machine_code": [...], "data_segment": ""})
    status, body = session.request("run")
    while session.is_running(body["run"]):
        state = session.advance(body["run"])    # about SLICE seconds of the program
        ...                                     # send state if there is one, serve other requests

A status is an HTTP status code. A body is what the API documents for that request.
"""
import json
import logging
import threading
import uuid

from backend.challenge import Challenge, ChallengeError, NotBuilt, Program, parse
from backend.isa import DEFAULT, module
from backend.isa.base import MAX_STEPS, LoadError
from backend.random_streams import SEED_MAX, SEED_MIN
from backend.timing_model import ConfigError, CycleError

logger = logging.getLogger(__name__)

EMIT_INTERVAL = 0.05            # a run hands over at most one state this often, and always the last one
SLICE = 0.005                   # seconds a run executes before advance() returns, unless told otherwise
MAX_STEP_COUNT = 5000
MEMORY_WINDOW_MAX_WORDS = 256


class BadRequest(ValueError):
    """A request whose parameters make no sense, for the reason in the message."""


class Session:
    def __init__(self, slice_seconds=SLICE, isa=DEFAULT):
        """isa is the id of the instruction set (backend/isa/__init__.py)."""
        isa = module(isa)
        self.assembler = isa.assembler()
        self.disassembler = isa.disassembler()
        self.simulator = isa.machine()
        self.run = None             # the id of the latest run
        self._slice = slice_seconds
        self._loop = None           # the latest run's yield_state generator, until that run ends
        self._last = {}             # run id -> its last state, until advance() hands it over
        self._limit = 0             # instructions that the latest run may execute
        self._clock = None          # the machine's own clock, while a loaded test has another in its place
        self._forget_test()
        # Ids never repeat, not even after a restart: a client compares them only for equality
        self._ids = (f"{uuid.uuid4().hex[:8]}-{n}" for n in range(1, 1 << 62))
        # Held while the simulator is in use, never while a caller waits or sends something
        self._lock = threading.RLock()

    # --- Requests ---

    def request(self, op, params=None):
        """Answers one request with (status, body). params is the request's parsed JSON body, or None."""
        answer = self._OPS[op]
        with self._lock:
            try:
                if params is not None and not isinstance(params, dict):
                    raise BadRequest("The request must be a JSON object.")
                return answer(self, params)
            except BadRequest as e:
                return self.refusal(op, str(e))
            except Exception as e:
                return self.failure(op, e)

    def request_json(self, op, params):
        """request() with JSON text on both sides, for a caller outside Python."""
        status, body = self.request(op, json.loads(params))
        return json.dumps({"status": status, "body": body})

    @staticmethod
    def refusal(op, message):
        """The answer to a request that cannot be understood."""
        return 400, ({"errors": [{"message": message}]} if op in ("assemble", "disassemble") else {"error": message})

    def failure(self, op, error):
        """The answer to a request that failed for a reason the session did not foresee."""
        logger.error(f"Unexpected error {self._DOING[op]}: {error}", exc_info=error)
        message = f"Internal server error {self._DOING[op]}: {error}"
        if op in ("assemble", "disassemble"):
            return 500, {"errors": [{"message": message}]}
        if op in ("step", "step_back", "input"):        # the machine may have changed, so send it
            try:
                with self._lock:
                    state = self._state()
            except Exception as e:
                logger.error(f"Failed to get the simulator state after an error: {e}", exc_info=True)
            else:
                state["error"] = state["error"] or message
                if op != "input":
                    state["state"] = "error"
                return 500, state
        return 500, {"error": message}

    _DOING = {
        "assemble": "during assembly", "disassemble": "during disassembly", "load": "during simulation load",
        "step": "during step", "step_back": "during step backward", "run": "starting simulation run",
        "pause": "during pause request", "input": "providing input", "reset": "during simulation reset",
        "state": "getting simulator state", "breakpoints": "setting breakpoints", "memory": "reading memory",
        "pipeline": "reading the pipeline", "config": "updating config", "get_config": "reading config",
        "check": "checking a program", "load_test": "loading a test", "read_challenge": "reading a challenge",
    }

    def _state(self, state=None):
        """The simulator's state (or the one given), with the id of the latest run."""
        state = self.simulator.get_state() if state is None else state
        if state["state"] == "finished" and state["pc"] == self._back:
            state["termination_reason"] = "The routine returned."
        state["run"] = self.run
        return state

    def _assemble(self, data):
        if not data:
            raise BadRequest("Empty request.")
        if "files" in data:
            source = data["files"]
            if not isinstance(source, list) or not all(
                    isinstance(f, dict) and isinstance(f.get("filename"), str) and isinstance(f.get("content"), str) for f in source):
                raise BadRequest("'files' must be a list of objects with the texts 'filename' and 'content'.")
        elif "assembly" in data:
            source = data["assembly"]
            if not isinstance(source, str):
                raise BadRequest("'assembly' must be text.")
        else:
            raise BadRequest("Missing 'assembly' or 'files' key in request.")
        return 200, self.assembler.assemble(source)

    def _disassemble(self, data):
        if not data or "machine_code" not in data or not isinstance(data["machine_code"], list):
            raise BadRequest("Missing/invalid 'machine_code' key (must be list of hex strings).")
        return 200, self.disassembler.disassemble(data["machine_code"])

    def _load(self, data):
        if not data or "machine_code" not in data or "data_segment" not in data:
            raise BadRequest("Missing 'machine_code' or 'data_segment' in request.")
        words, segment, entry = data["machine_code"], data["data_segment"], data.get("entry_point")
        if not isinstance(words, list) or not all(isinstance(w, dict) and isinstance(w.get("hex"), str) for w in words):
            raise BadRequest("'machine_code' must be a list of objects with the text 'hex', as assembling a program gives.")
        if segment is not None and not isinstance(segment, str):
            raise BadRequest("'data_segment' must be a string of hex bytes.")
        if entry is not None and type(entry) is not int:
            raise BadRequest("'entry_point' must be an address as a number, or null.")
        seed, before = data.get("seed"), self.simulator.seed
        if seed is not None and (type(seed) is not int or not SEED_MIN <= seed <= SEED_MAX):
            raise BadRequest(f"'seed' must be a whole number from {SEED_MIN} to {SEED_MAX}, or null.")
        self.simulator.seed = seed
        try:
            self.simulator.load_program([w["hex"] for w in words], segment, entry_point=entry)
        except LoadError as e:
            self.simulator.seed = before
            return 400, {"error": str(e)}
        self._forget_test()
        self._end_run()
        return 200, self._state()

    def _step(self, data):
        if self.simulator.state not in ("loaded", "paused", "input_wait"):
            return 400, {"error": f"Simulator not in a state that can step (state={self.simulator.state})."}
        count = data.get("count", 1) if isinstance(data, dict) else 1
        if type(count) is not int or not 1 <= count <= MAX_STEP_COUNT:
            return 400, {"error": f"'count' must be an integer from 1 to {MAX_STEP_COUNT}."}
        before = self.simulator.steps_executed
        state = self.simulator.step(count)
        while (taken := self._type_line()) is not None:
            left = count - (self.simulator.steps_executed - before)
            state = self.simulator.step(left) if taken and left > 0 else self.simulator.get_state()
            if not taken:
                break
        return 200, self._state(state)

    def _step_back(self, data):
        if self.simulator.state == "running":
            return 400, {"error": "Pause the running simulation before stepping backward."}
        state = self.simulator.step_backward()
        while self._typed and self._typed[-1] > self.simulator.steps_executed:
            self._typed.pop()
        return 200, self._state(state)

    def _run(self, data):
        limit = MAX_STEPS
        if data and "steps" in data:
            try:
                limit = min(int(data["steps"]), MAX_STEPS * 10)
            except (ValueError, TypeError):
                pass
        if not self.simulator.prepare_run():
            return 400, {"error": f"Simulator not in a state that can run (state={self.simulator.state})."}
        self.run = next(self._ids)
        self._limit = self.simulator.steps_executed + limit
        self._loop = self._started()
        return 200, {"message": "Simulation run started. State updates will stream via WebSocket.", "run": self.run}

    def _pause(self, data):
        if self.simulator.state == "running":
            self.simulator.state = "paused"
            self._end_run()
        return 200, self._state()

    def _input(self, data):
        if not data or "input_data" not in data:
            return 400, {"error": "Missing 'input_data' in request."}
        if self.simulator.state != "input_wait":
            return 400, {"error": "Simulator is not currently waiting for input."}
        taken = self.simulator.provide_input(str(data["input_data"]))
        if self.simulator.state != "input_wait":
            self._typed.append(self.simulator.steps_executed)       # takes the place of a line of the test
        return 200 if taken or self.simulator.state == "input_wait" else 400, self._state()

    def _reset(self, data):
        self._forget_test()
        self.simulator.reset()
        self._end_run()
        return 200, self._state()

    def _get_state(self, data):
        return 200, self._state()

    def _breakpoints(self, data):
        data = data or {}

        def addresses(values):
            return {int(v, 0) if isinstance(v, str) else int(v) for v in values or []}

        try:
            if "breakpoints" in data:
                self.simulator.breakpoints = addresses(data["breakpoints"])
            if "watchpoints" in data:
                self.simulator.watchpoints = addresses(data["watchpoints"])
        except (TypeError, ValueError) as e:
            return 400, {"error": f"Breakpoints/watchpoints must be integer addresses: {e}"}
        return 200, {"message": "Breakpoints updated", "breakpoints": list(self.simulator.breakpoints),
                     "watchpoints": list(self.simulator.watchpoints)}

    def _memory(self, data):
        """`words` aligned 32-bit words starting at `addr` rounded down to a multiple of 4. Both may
        be integers or their text."""
        addr_text, words_text = (str(data.get(key, default)).strip() for key, default in (("addr", ""), ("words", 64)))
        try:
            addr = int(addr_text, 0)
        except ValueError:
            return 400, {"error": f"Invalid 'addr': '{addr_text}' (use a decimal or 0x-prefixed hex integer)."}
        try:
            words = int(words_text, 0)
        except ValueError:
            return 400, {"error": f"Invalid 'words': '{words_text}'."}
        if not 0 <= addr <= 0xFFFFFFFF:
            return 400, {"error": "'addr' must be a 32-bit unsigned address."}
        if not 1 <= words <= MEMORY_WINDOW_MAX_WORDS:
            return 400, {"error": f"'words' must be between 1 and {MEMORY_WINDOW_MAX_WORDS}."}
        base, values = self.simulator.read_memory_window(addr, words)
        return 200, {"base": base, "words": values}

    def _pipeline(self, data):
        """What the pipeline holds in one `cycle` of its diagram, an integer or its text: the `pipeline` of a state,
        with that cycle in place of the present one. A run is refused, as its diagram moves on all the time."""
        text = str((data or {}).get("cycle", "")).strip()
        try:
            cycle = int(text)
        except ValueError:
            return 400, {"error": f"Invalid 'cycle': '{text}' (use a whole number)."}
        if self.simulator.state == "running":
            return 409, {"error": "Pause the running simulation before looking at a cycle of the pipeline."}
        try:
            return 200, self.simulator.read_pipeline(cycle)
        except CycleError as e:
            return 400, {"error": str(e)}

    def _config(self, data):
        """Applies any subset of the timing model's config and replays the executed instructions."""
        if not isinstance(data, dict):
            return 400, {"error": "Request body must be a JSON object with config fields."}
        # Accept either the config fields directly or wrapped as {"config": {...}}
        patch = data["config"] if set(data) == {"config"} and isinstance(data["config"], dict) else data
        if self.simulator.state == "running":
            return 409, {"error": "Pause the running simulation before changing the configuration."}
        try:
            result = self.simulator.apply_config(patch)
        except ConfigError as e:
            return 400, {"error": str(e), "config": self.simulator.config}
        return 200, {**self._state(), "message": result["message"], "replayed": result["replayed"],
                     "pending": result["pending"]}

    def _get_config(self, data):
        return 200, self.simulator.config

    # --- Challenges ---

    def _is_for_here(self, challenge):
        if challenge.isa is not self.simulator.isa:
            raise BadRequest(f"This challenge is for {challenge.isa.name}, and this simulator is for {self.simulator.isa.name}.")

    def _read_challenge(self, data):
        """What the text of a challenge.toml says, and the whole configuration that it counts cycles on, or None."""
        if not data or not isinstance(data.get("text"), str):
            raise BadRequest("'text' must be text.")
        try:
            challenge = Challenge(parse(data["text"]))
        except ChallengeError as e:
            raise BadRequest(str(e)) from None
        self._is_for_here(challenge)
        return 200, {"challenge": challenge.data, "timing": challenge.timing}

    def _test(self, data):
        """The learner's program, ready for the tests of a challenge, and the number of one of them."""
        if not data or not isinstance(data.get("source"), str):
            raise BadRequest("'source' must be text.")
        try:
            challenge = Challenge(data.get("challenge"))
        except ChallengeError as e:
            raise BadRequest(f"This challenge cannot be used. {e}") from None
        self._is_for_here(challenge)
        n = data.get("test")
        if type(n) is not int or not 0 <= n < len(challenge.tests):
            raise BadRequest(f"'test' must be a whole number from 0 to {len(challenge.tests) - 1}.")
        return Program(challenge, data["source"]), n

    def _check(self, data):
        """What one test of a challenge says about a program. It runs on a machine of its own."""
        program, n = self._test(data)
        return 200, program.check(n)

    def _load_test(self, data):
        """Loads a program as a test begins it. The session then types the test's input, each line when it is asked for."""
        program, n = self._test(data)
        clock = self._clock or self.simulator.clock
        try:
            program.load(n, self.simulator)
        except NotBuilt as e:
            return 400, {"error": e.args[0]}
        self._clock, self._typed = clock, []
        self._lines = program.challenge.tests[n].get("input", [])
        self._back = program.back if program.challenge.routine else None
        self._end_run()
        return 200, self._state()

    def _forget_test(self):
        if self._clock:
            self.simulator.clock, self._clock = self._clock, None
        self._lines = []            # what the loaded test types
        self._typed = []            # for each line that was typed, by the test or by hand, after how many instructions
        self._back = None           # the address that the routine of the loaded test returns to

    def _type_line(self):
        """Types the test's next line if the program waits for one. Returns None if there is none to type, and otherwise
        whether the program can go on. One that refuses the line waits for another, as it would from anyone who types."""
        if self.simulator.state != "input_wait" or len(self._typed) >= len(self._lines):
            return None
        self.simulator.provide_input(self._lines[len(self._typed)])
        if self.simulator.state != "input_wait":
            self._typed.append(self.simulator.steps_executed)
        return self.simulator.state == "paused"

    _OPS = {
        "assemble": _assemble, "disassemble": _disassemble, "load": _load, "step": _step, "step_back": _step_back,
        "run": _run, "pause": _pause, "input": _input, "reset": _reset, "state": _get_state,
        "breakpoints": _breakpoints, "memory": _memory, "pipeline": _pipeline, "config": _config, "get_config": _get_config,
        "check": _check, "load_test": _load_test, "read_challenge": _read_challenge,
    }

    # --- Runs ---

    def _started(self):
        """The states of a run that the simulator is ready for."""
        return self.simulator.yield_state(self._limit - self.simulator.steps_executed, min_interval=EMIT_INTERVAL,
                                          idle_interval=self._slice, prepared=True)

    def is_running(self, run):
        """Whether advance(run) still has something to do: instructions to execute, or the run's last
        state to hand over."""
        return run in self._last or (run == self.run and self._loop is not None)

    def advance(self, run):
        """Executes the next slice of a run. Returns a state when one is due, otherwise None. Every run
        hands over exactly one state that is not "running", its last, whatever ended it."""
        with self._lock:
            if run in self._last:
                return self._last.pop(run)
            if run != self.run or self._loop is None:
                return None
            try:
                state = next(self._loop)
            except Exception as e:
                self.fail_run(run, e)
                return self._last.pop(run)
            if state is None:
                return None
            if state["state"] == "input_wait" and self._type_line() is not None:
                if self.simulator.resume_run():
                    self._loop = self._started()
                    return None
                state = self.simulator.get_state()
            if state["state"] != "running":
                self._loop = None
            return self._state(state)

    def advance_json(self, run):
        """advance() for a caller outside Python: the state as JSON text, or None."""
        state = self.advance(run)
        return None if state is None else json.dumps(state)

    def fail_run(self, run, error):
        """Ends a run that cannot go on, for example because its states cannot be sent. Its last state
        is an "error". Does nothing if the run is already over."""
        with self._lock:
            if run == self.run and self._loop is not None:
                logger.error(f"Error during simulation run: {error}", exc_info=error)
                self.simulator.state = "error"
                self.simulator.error_message = f"Internal error during run: {error}"
                self._end_run()

    def _end_run(self):
        """Ends the run in progress, if there is one, with the machine's present state as its last."""
        if self._loop is not None:
            self._loop = None
            self._last[self.run] = self._state()
