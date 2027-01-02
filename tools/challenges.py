#!/usr/bin/env python3
"""Checks the challenges in challenges/<isa>/ and writes what the pages need of them.

    python tools/challenges.py gen              rewrite the generated files
    python tools/challenges.py check            every rule of docs/spec/challenge-v1.md; exit 1 if one is broken
    python tools/challenges.py try ID FILE      what the page would say about a program, test by test; ID can be the
                                                challenge.toml of a challenge of your own
    python tools/challenges.py grade FOLDER     check every program in a folder, as handed in by a class

For each instruction set gen writes frontend/src/isa/<isa>/challenges.generated.ts, with what each solution costs.
check fails if a solution does not pass or is slow, if a starter passes already, if a wrong-*.s does not fail the test
that its first comment names ("# fails: an empty array"), or if a generated file is out of date.

grade looks for .s and .asm files in the folder and the folders in it. A file that the page saved says at its end which
challenge it is for; for others, and for a challenge of your own, there is --challenge ID or --challenge my-challenge.toml.
What a file says about its own result is not read. --csv FILE writes a table for a spreadsheet. Exit 1 if a file could not
be graded.

Needs Python 3.11 or later, for tomllib, and nothing else.
"""
import argparse
import codecs
import csv
import json
import logging
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.challenge import GOALS, ID, STOP_AFTER, Challenge, ChallengeError, Program, parse  # noqa: E402

logging.disable(logging.ERROR)      # the simulator logs the mistakes that wrong programs are there to make
CHALLENGES = ROOT / "challenges"
FAILS = re.compile(r"\bfails: *(.+?) *$")
# What the Practice page knows. Only a challenge that is published has to keep to it, not one that somebody grades with
KNOWN = {"topic": ("Basics", "Procedures & stack", "Memory & cache", "Pipeline", "Floating point", "Console I/O"),
         "level": ("Start here", "Core", "Deeper")}

PROGRAMS = (".s", ".asm")
LARGEST = 1_000_000             # bytes; no program that somebody wrote is that long
# The comments that the page puts at the end of a program that it saves (docs/spec/challenge-v1.md, "Saved programs")
RESULT = re.compile(r"\s*(\S+)\s+--- Opcodile result [0-9]+\s*")
SAVED_FOR = re.compile(rf"challenge: *([a-z0-9]+)/({ID.pattern}), *version ([0-9]+)")
COLUMNS = ("file", "challenge", "solved", "tests passed", "tests", "instructions", "cycles", "stalls", "message", "note")


def text(path):
    """A file that an author of challenges wrote. Editors on Windows put a mark at the beginning."""
    try:
        return path.read_bytes().decode("utf-8-sig").replace("\r\n", "\n")
    except UnicodeDecodeError:
        raise ChallengeError(f"{path.name} is not UTF-8: save it with that encoding") from None


def load_toml(path):
    return parse(text(path))


def program_text(path):
    """A learner's program as the page opens it: older editors on Windows do not write UTF-8."""
    raw = path.read_bytes()
    try:
        source = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        source = raw.decode("cp1252", errors="replace")
    return source.replace("\r\n", "\n").replace("\r", "\n")


class Entry:
    """A challenge with its folder."""

    def __init__(self, folder):
        self.folder = folder
        self.challenge = Challenge(load_toml(folder / "challenge.toml"))
        for key, name in (("id", folder.name), ("isa", folder.parent.name)):
            if self.challenge.data[key] != name:
                raise ChallengeError(f"{key}: must be {name!r}, as the folder is called")
        for key, known in KNOWN.items():
            if self.challenge.data[key] not in known:
                raise ChallengeError(f"{key}: must be one of {', '.join(known)}")
        if "starter" in self.challenge.data:
            raise ChallengeError("starter: here it is the file starter.s")
        if not self.challenge.solutions:
            raise ChallengeError("the challenge: solution must be there")
        files = ["starter.s", *(s["file"] for s in self.challenge.solutions)]
        for file in files:
            if not (folder / file).is_file():
                raise ChallengeError(f"the file {file} is missing")
        known = {*files, "challenge.toml"}
        for path in sorted(folder.iterdir()):
            if path.name not in known and not re.fullmatch(r"wrong-[a-z0-9-]+\.s", path.name):
                raise ChallengeError(f"{path.name} is no file of a challenge; an unused solution needs a [[solution]]")
            text(path)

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
        sources = [text(self.folder / s["file"]) for s in challenge.solutions]
        return {"spec": challenge.data, "timing": challenge.timing, "starter": text(self.folder / "starter.s"),
                "costs": [Program(challenge, source).check(challenge.measured)["costs"] for source in sources],
                "solutions": [None if s.get("show") == "never" else source for s, source in zip(challenge.solutions, sources)]}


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
    try:
        challenge = named_challenge(args.id)
        program = Program(challenge, program_text(Path(args.file)))
    except (NotGraded, ChallengeError, OSError) as e:
        print(e, file=sys.stderr)
        return 2
    results = [program.check(n) for n in range(len(challenge.tests))]
    for test, result in zip(challenge.tests, results):
        passed, costs = result["status"] == "passed", result["costs"]
        print(f"{'passed' if passed else 'FAILED'}  {test['name']}" + ("" if passed else f": {result['message']}"))
        if costs:
            print("        " + ", ".join(f"{costs[what]:,} {what if costs[what] != 1 else what[:-1]}" for what in (GOALS if challenge.timing else ("instructions",))))
    return 0 if all(r["status"] == "passed" for r in results) else 1


class NotGraded(Exception):
    """Why a file could not be graded."""


def saved_for(source):
    """(instruction set, id, version) of the challenge that a program was saved for, or None if it does not say so."""
    lines = source.split("\n")
    found = [(n, m[1]) for n, m in enumerate(map(RESULT.fullmatch, lines)) if m]
    if found:
        start, sign = found[-1]
        for line in lines[start + 1:]:
            if not line.lstrip().startswith(sign):
                break
            m = SAVED_FOR.match(line.lstrip()[len(sign):].strip())
            if m:
                return m[1], m[2], int(m[3])
    return None


def read_program(path):
    if path.suffix.lower() not in PROGRAMS:
        raise NotGraded(f"only {' and '.join(PROGRAMS)} files are programs")
    if path.stat().st_size > LARGEST:
        raise NotGraded("the file is too large for a program")
    source = program_text(path)
    if "\0" in source:
        raise NotGraded("the file is no plain text")
    return source


def known_challenge(isa, name):
    folder = CHALLENGES / isa / name
    if not (folder / "challenge.toml").is_file():
        raise NotGraded(f"there is no challenge {isa}/{name} here")
    return Entry(folder).challenge


def named_challenge(name):
    """The challenge that somebody names on the command line: by its id, or by the challenge.toml of one of their own."""
    if name.lower().endswith(".toml"):
        return Challenge(load_toml(Path(name)))
    isa, _, name = name.rpartition("/")
    return known_challenge(isa or "mips32", name)


def grade(path, given, known):
    """The row of the table for one file. given is the challenge for all files, or None; known keeps those that were read."""
    source = read_program(path)
    said, note = saved_for(source), ""
    if given:
        challenge = given
    elif said:
        if said[:2] not in known:
            known[said[:2]] = known_challenge(*said[:2])
        challenge = known[said[:2]]
    else:
        raise NotGraded("the file does not say which challenge it is for: use --challenge")
    name = f"{challenge.isa.id}/{challenge.id}"
    if said and "/".join(said[:2]) != name:
        note = f"saved for {'/'.join(said[:2])}"
    elif said and said[2] != challenge.data["version"]:
        note = f"saved for version {said[2]}, checked with version {challenge.data['version']}"

    # As on the page: after a program that cannot run, or that does not end, the other tests are not tried
    program, results = Program(challenge, source), []
    for n in range(len(challenge.tests)):
        results.append(program.check(n))
        if results[-1]["status"] == "not-built" or (results[-1]["costs"] or {"instructions": 0})["instructions"] > challenge.stop_after:
            break
    passed = sum(r["status"] == "passed" for r in results)
    failed = next(((t["name"], r["message"]) for t, r in zip(challenge.tests, results) if r["status"] != "passed"), None)
    measured = challenge.measured
    costs = (results[measured]["costs"] if measured < len(results) else None) or {}
    return {"file": "", "challenge": name, "solved": "no" if failed else "yes", "tests passed": passed, "tests": len(challenge.tests),
            "instructions": costs.get("instructions", ""), "cycles": costs.get("cycles", "") if challenge.timing else "",
            "stalls": costs.get("stalls", "") if challenge.timing else "", "message": f"{failed[0]}: {failed[1]}" if failed else "", "note": note}


def plain(value):
    """Text from a file that somebody handed in, or its name, with the characters written out that a terminal acts on."""
    if not isinstance(value, str):
        return value
    return "".join(c.encode("unicode_escape").decode() if unicodedata.category(c) in ("Cc", "Cs") else c for c in value)


def cell(value):
    """Text from a file that somebody handed in must not be a formula in a spreadsheet."""
    return f"'{value}" if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


def cmd_grade(args):
    folder, table = Path(args.folder), Path(args.csv) if args.csv else None
    try:
        if not folder.is_dir():
            raise NotGraded(f"{folder} is no folder")
        if table and table.suffix.lower() in PROGRAMS:
            raise NotGraded(f"{table} has the name of a program, so nothing is written: give another name, like results.csv")
        if table and table.is_file() and table.stat().st_size and not table.read_bytes().removeprefix(codecs.BOM_UTF8).startswith(b"file,challenge,"):
            raise NotGraded(f"{table} is there already and is no table of results, so nothing is written: give another name")
        given = named_challenge(args.challenge) if args.challenge else None
        # The mark tells Excel that it is UTF-8. An earlier table stays until there is a new one
        out = table.open("a", encoding="utf-8-sig", newline="") if table else None
    except (NotGraded, ChallengeError, OSError) as e:
        print(e, file=sys.stderr)
        return 2

    rows, known = [], {}
    for path in sorted(p for p in folder.rglob("*") if p.is_file() and not p.is_symlink()):
        # What systems put beside the files of people, and the table itself
        if any(part.startswith(".") or part == "__MACOSX" for part in path.relative_to(folder).parts) or (table and path.samefile(table)):
            continue
        try:
            row = grade(path, given, known)
        except (NotGraded, ChallengeError, OSError) as e:
            row = {"note": f"not graded: {e}"}
        except Exception as e:      # one program that breaks the simulator must not keep the others from being graded
            row = {"note": f"not graded: the simulator failed with {type(e).__name__}: {e}"}
        row = {k: plain(v) for k, v in (row | {"file": path.relative_to(folder).as_posix()}).items()}
        rows.append(row)
        if "solved" in row:
            print(f"{'solved' if row['solved'] == 'yes' else 'NOT   '}  {row['file']}  {row['challenge']}, {row['tests passed']} of {row['tests']} tests"
                  + "".join(f"\n        {x}" for x in (row["message"], row["note"]) if x))
        else:
            print(f"?       {row['file']}\n        {row['note']}")
    if out:
        with out:
            out.seek(0)
            out.truncate()
            writer = csv.DictWriter(out, COLUMNS, restval="")
            writer.writeheader()
            writer.writerows({k: cell(v) for k, v in row.items()} for row in rows)
    graded = [r for r in rows if "solved" in r]
    solved = sum(r["solved"] == "yes" for r in graded)
    print(f"{len(graded)} programs graded: {solved} solved, {len(graded) - solved} not. {len(rows) - len(graded)} files not graded")
    return 0 if graded and len(graded) == len(rows) else 1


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
    command = commands.add_parser("grade", help="check every program in a folder")
    command.set_defaults(run=cmd_grade)
    command.add_argument("folder")
    command.add_argument("--challenge", metavar="ID", help="the challenge of all files, also as a challenge.toml of your own")
    command.add_argument("--csv", metavar="FILE", help="write a table for a spreadsheet")
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(errors="backslashreplace")       # a name in another script must not stop the command
    return args.run(args)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
