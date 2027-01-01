#!/usr/bin/env python3
"""Checks the challenges in challenges/<isa>/ and writes what the pages need of them.

    python tools/challenges.py gen              rewrite the generated files
    python tools/challenges.py check            every rule of docs/spec/challenge-v1.md; exit 1 if one is broken
    python tools/challenges.py try ID FILE      what the page would say about a program, test by test

For each instruction set gen writes frontend/src/isa/<isa>/challenges.generated.ts, with what each solution costs.
check fails if a solution does not pass or is slow, if a starter passes already, if a wrong-*.s does not fail the test
that its first comment names ("# fails: an empty array"), or if a generated file is out of date.

Needs Python 3.11 or later, for tomllib, and nothing else.
"""
import argparse
import json
import logging
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.challenge import ID, STOP_AFTER, Challenge, ChallengeError, Program  # noqa: E402

logging.disable(logging.ERROR)      # the simulator logs the mistakes that wrong programs are there to make
CHALLENGES = ROOT / "challenges"
FAILS = re.compile(r"\bfails: *(.+?) *$")


def load_toml(path):
    try:
        return tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as e:
        hint = " A table in { } has to stand on one line: write data.numbers = [...] instead." if "inline table" in str(e).lower() else ""
        raise ChallengeError(f"{e}.{hint}") from None


def text(path):
    return path.read_text(encoding="utf-8").replace("\r\n", "\n")


class Entry:
    """A challenge with its folder."""

    def __init__(self, folder):
        self.folder = folder
        self.challenge = Challenge(load_toml(folder / "challenge.toml"))
        for key, name in (("id", folder.name), ("isa", folder.parent.name)):
            if self.challenge.data[key] != name:
                raise ChallengeError(f"{key}: must be {name!r}, as the folder is called")
        files = ["starter.s", *(s["file"] for s in self.challenge.solutions)]
        for file in files:
            if not (folder / file).is_file():
                raise ChallengeError(f"the file {file} is missing")
        known = {*files, "challenge.toml"}
        for path in sorted(folder.iterdir()):
            if path.name not in known and not re.fullmatch(r"wrong-[a-z0-9-]+\.s", path.name):
                raise ChallengeError(f"{path.name} is no file of a challenge; an unused solution needs a [[solution]]")

    def results(self, source, then=None):
        """What each test says about a program, perhaps with more lines behind its last instruction."""
        program = Program(self.challenge, source)
        if then:
            program.append(then)
        return [program.check(n) for n in range(len(self.challenge.tests))]

    def problems(self):
        """Every rule that needs a run."""
        tests = self.challenge.tests
        for solution in self.challenge.solutions:
            source = text(self.folder / solution["file"])
            variants = [("", None)]
            if not self.challenge.routine:      # also as a learner would end it who has learnt to
                variants.append((", with the lines that end a program added,", "\n".join(self.challenge.isa.environment["exit"])))
            for how, then in variants:
                for test, result in zip(tests, self.results(source, then)):
                    if result["status"] != "passed":
                        yield f"{solution['file']}{how} does not pass {test['name']!r}: {result['message']}"
                    elif result["costs"]["instructions"] > self.challenge.stop_after / 4:
                        yield (f"{solution['file']} takes {result['costs']['instructions']:,} instructions for {test['name']!r}, more than a "
                               f"quarter of the {self.challenge.stop_after:,} after which a test is stopped")
        if all(r["status"] == "passed" for r in self.results(text(self.folder / "starter.s"))):
            yield "starter.s passes already"
        for path in sorted(self.folder.glob("wrong-*.s")):
            source = text(path)
            named = FAILS.search(source.split("\n", 1)[0])
            if not named:
                yield f"{path.name}: the first line must be a comment that names a test, like \"fails: {tests[0]['name']}\""
            elif named[1] not in [t["name"] for t in tests]:
                yield f"{path.name}: there is no test {named[1]!r}"
            else:
                result = self.results(source)[[t["name"] for t in tests].index(named[1])]
                if result["status"] == "passed":
                    yield f"{path.name} passes {named[1]!r}, which it should fail"
                elif result["status"] == "not-built":
                    yield f"{path.name} does not run at all: {result['message']}"

    def generated(self):
        """What the pages get: the challenge as it is written, and what its files say and cost."""
        challenge = self.challenge
        shown = next((g["test"] for g in challenge.goals), challenge.tests[0]["name"])
        n = [t["name"] for t in challenge.tests].index(shown)
        costs = [Program(challenge, text(self.folder / s["file"])).check(n)["costs"] for s in challenge.solutions]
        return {"spec": challenge.data, "timing": challenge.timing, "starter": text(self.folder / "starter.s"), "costs": costs}


def read_sets(path, ids):
    """The sets of an instruction set. Each challenge is in exactly one."""
    def require(condition, message):
        if not condition:
            raise ChallengeError(message)

    def is_list(value, pattern=None):
        return isinstance(value, list) and all(isinstance(x, str) and (not pattern or pattern.fullmatch(x)) for x in value)

    data = load_toml(path)
    require(not set(data) - {"format", "set", "retired"}, f"unknown keys {sorted(set(data) - {'format', 'set', 'retired'})}")
    require(data.get("format") == 1, "format must be 1")
    retired, sets, place = data.get("retired", []), data.get("set"), {}
    require(is_list(retired, ID), "retired must be a list of the ids of challenges that are gone")
    require(isinstance(sets, list) and sets, "needs at least one [[set]]")
    for s in sets:
        require(isinstance(s, dict) and set(s) == {"id", "title", "challenges"}, "a [[set]] has id, title and challenges, and nothing else")
        require(isinstance(s["id"], str) and ID.fullmatch(s["id"]), f"{s['id']!r} cannot be the id of a set")
        require(isinstance(s["title"], str) and s["title"].strip(), f"set {s['id']!r} needs a title")
        require([x["id"] for x in sets].count(s["id"]) == 1, f"two sets have the id {s['id']!r}")
        require(is_list(s["challenges"]) and s["challenges"], f"set {s['id']!r}: challenges must be a list of ids")
        for name in s["challenges"]:
            require(name in ids, f"set {s['id']!r}: there is no challenge {name!r}")
            require(name not in place, f"{name!r} is in {place.get(name)!r} and in {s['id']!r}" if place.get(name) != s["id"] else f"{name!r} is twice in {s['id']!r}")
            place[name] = s["id"]
    for name in ids:
        require(name in place, f"{name!r} is in no set")
        require(name not in retired, f"{name!r} is retired: an id is never used again, because it is in links and in saved work")
    return sets


def render(isa, sets, entries):
    def js(value):
        return json.dumps(value, ensure_ascii=False, separators=(", ", ": "))

    lines = [f"// Generated by tools/challenges.py from challenges/{isa}/. Do not edit:",
             "// change the files there and run `python tools/challenges.py gen`.", "",
             "import type { ChallengeEntry, ChallengeSet } from '../challenge';", "",
             "export const CHALLENGE_SETS: readonly ChallengeSet[] = ["]
    lines += [f"  {js(s)}," for s in sets] + ["];", "", "export const CHALLENGES: readonly ChallengeEntry[] = ["]
    for name in (name for s in sets for name in s["challenges"]):
        made = entries[name].generated()
        lines += ["  {", "    spec: {"] + [f"      {js(k)}: {js(v)}," for k, v in made.pop("spec").items()] + ["    },"]
        lines += [f"    {k}: {js(v)}," for k, v in made.items()] + ["  },"]
    return "\n".join([*lines, "];", ""])


def isa_folders(root):
    return sorted(p.parent for p in root.glob("*/sets.toml"))


def read_folder(folder):
    """(sets, {id: Entry}, what is wrong) of one instruction set."""
    entries, problems, sets = {}, [], None
    names = sorted(p.name for p in folder.iterdir() if p.is_dir())
    for name in names:
        try:
            entries[name] = Entry(folder / name)
        except (ChallengeError, OSError) as e:
            problems.append(f"{folder.name}/{name}: {e}")
    try:
        sets = read_sets(folder / "sets.toml", names)
    except ChallengeError as e:
        problems.append(f"{folder.name}/sets.toml: {e}")
    return sets, entries, problems


def generated_path(isa):
    return ROOT / "frontend" / "src" / "isa" / isa / "challenges.generated.ts"


def cmd_gen(args):
    for folder in isa_folders(CHALLENGES):
        sets, entries, problems = read_folder(folder)
        if problems:
            print("\n".join(problems), file=sys.stderr)
            return 1
        path, new = generated_path(folder.name), render(folder.name, sets, entries)
        if not path.exists() or text(path) != new:
            path.write_text(new, encoding="utf-8", newline="\n")
            print(f"wrote {path.relative_to(ROOT).as_posix()}")
    return 0


def check(root=CHALLENGES, path_of=generated_path):
    """Everything that is wrong, as lines."""
    found, count = [], 0
    for folder in isa_folders(root):
        sets, entries, problems = read_folder(folder)
        found += problems
        for name, entry in entries.items():
            count += 1
            found += [f"{folder.name}/{name}: {p}" for p in entry.problems()]
        if not problems:
            path = path_of(folder.name)
            if not path.exists() or text(path) != render(folder.name, sets, entries):
                found.append(f"{path.name} of {folder.name} is out of date: run python tools/challenges.py gen")
    return found, count


def cmd_check(args):
    found, count = check()
    if found:
        print("\n".join(found), file=sys.stderr)
        return 1
    print(f"{count} challenges: every solution passes, and every wrong program fails where it says")
    return 0


def cmd_try(args):
    isa, _, name = args.id.rpartition("/")
    try:
        entry = Entry(CHALLENGES / (isa or "mips32") / name)
        results = entry.results(text(Path(args.file)))
    except (ChallengeError, OSError) as e:
        print(e, file=sys.stderr)
        return 2
    for test, result in zip(entry.challenge.tests, results):
        passed = result["status"] == "passed"
        print(f"{'passed' if passed else 'FAILED'}  {test['name']}" + ("" if passed else f": {result['message']}"))
    return 0 if all(r["status"] == "passed" for r in results) else 1


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    commands = parser.add_subparsers(required=True)
    for name, run, about in (("gen", cmd_gen, "rewrite the generated files"), ("check", cmd_check, "check every rule"),
                             ("try", cmd_try, "check a program")):
        command = commands.add_parser(name, help=about)
        command.set_defaults(run=run)
        if name == "try":
            command.add_argument("id")
            command.add_argument("file")
    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
