#!/usr/bin/env python3
"""Points out what makes a pull request hard to review, or changes more than it needs to.

    python tools/check_pull_request.py BASE HEAD      compare two commits, as in: develop my-branch

It lists what stands out as Markdown, and prints nothing if nothing does. It is a hint for the person who reviews and
not a verdict: a good change can stand out too. It reads both versions with git and runs nothing of them. The limits
come from the pull requests that this project has merged: most of them have nothing that stands out.

    reworded      comments and docstrings that changed although no code beside them did
    reformatted   lines that differ only in spaces, line breaks, quotes or trailing commas
    moved         lines that were taken out in one place and put back in another
    size          many lines or files, without tests, documents and generated files
    tests         far more lines of tests than of code, or a change of code without any
    generated     generated files that changed although their source did not
    sensitive     what the project builds, installs or publishes with
"""
import ast
import io
import re
import subprocess
import sys
import tokenize
from collections import Counter, namedtuple

REWORDED_LINES = 3
REFORMATTED_LINES = 5
MOVED_LINES = 12
CODE_LINES = 400
CODE_FILES = 12
TEST_LINES = 60         # fewer than this are never too many
TESTS_PER_LINE = 5

TESTS = ("backend/tests/", "frontend/tests/", "conformance/")
GENERATED = {   # what is generated: what it comes from
    "backend/isa/mips32/_table.py": ("isa/", "tools/gen_isa.py"),
    "frontend/src/isa/mips32/table.generated.ts": ("isa/", "tools/gen_isa.py"),
    "isa/mips32/table.json": ("isa/mips32/instructions.toml", "isa/mips32/registers.toml", "isa/mips32/environment.toml", "tools/gen_isa.py"),
    "isa/mips32/golden.json": ("isa/mips32/instructions.toml", "tools/gen_isa.py"),
    "frontend/src/isa/mips32/challenges.generated.ts": ("challenges/mips32/", "backend/", "isa/", "tools/challenges.py"),
    "conformance/mips32/traces/": ("backend/", "isa/", "conformance/mips32/programs/", "tools/traces.py"),
}
SENSITIVE = re.compile(r"\.github/|frontend/scripts/|LICENSE$|(.*/)?(\.gitattributes|\.npmrc|package(-lock)?\.json|[^/]*\.config\.[cm]?[jt]s|wrangler\.jsonc|_headers"
                       r"|requirements[^/]*\.txt|conftest\.py|pytest\.ini|pyproject\.toml|setup\.(py|cfg)|tox\.ini)$")
SCRIPTS = (".ts", ".tsx", ".js", ".mjs", ".css")

Hunk = namedtuple("Hunk", "path old new removed added")   # old, new: the numbers of the first removed and added line


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True).stdout.decode("utf-8", "replace")


def unquoted(name):
    """A path from the head of a diff. Git writes it as a C string if there is a quote or a control character in it."""
    name = name.rstrip("\t")
    if name.startswith('"'):
        name = name[1:-1].encode().decode("unicode_escape").encode("latin-1").decode("utf-8", "replace")
    return name


def parse(diff):
    """The hunks of a diff without context lines."""
    hunks, old, new = [], None, None
    for line in diff.split("\n"):
        if line.startswith("diff --git "):
            old = new = None
        elif line.startswith("--- ") and new is None:
            old = unquoted(line[4:]).removeprefix("a/")
        elif line.startswith("+++ ") and new is None:
            new = unquoted(line[4:]).removeprefix("b/")
            path = old if new == "/dev/null" else new
        elif line.startswith("@@ "):
            start = re.match(r"@@ -(\d+)\S* \+(\d+)", line)
            hunks.append(Hunk(path, int(start[1]), int(start[2]), [], []))
        elif new is not None and line[:1] in ("-", "+"):
            (hunks[-1].removed if line[0] == "-" else hunks[-1].added).append(line[1:].rstrip("\r"))
    return hunks


def prose_lines(path, text):
    """The numbers of the lines that hold only a comment or a docstring."""
    found = set()
    if path.endswith(".py"):
        try:
            for node in ast.walk(ast.parse(text)):
                if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                    found.update(range(node.lineno, node.end_lineno + 1))
            for token in tokenize.generate_tokens(io.StringIO(text).readline):
                if token.type == tokenize.COMMENT and token.line.lstrip().startswith("#"):
                    found.add(token.start[0])
        except (SyntaxError, ValueError, RecursionError, tokenize.TokenError):
            pass    # a file that Python cannot read has no comments that we know of
    elif path.endswith(SCRIPTS):
        inside = False
        for number, line in enumerate(text.split("\n"), 1):
            line = line.strip()
            if inside or line.startswith(("//", "/*", "{/*")):
                found.add(number)
                inside = "*/" not in line and (inside or not line.startswith("//"))
    return found


def plain(lines):
    """Lines apart from their layout. Spaces inside a string are part of it."""
    text = re.sub(r'"[^"\n]*"|\s+', lambda m: m[0] if m[0][0] == '"' else "", "\n".join(lines).replace("'", '"'))
    return re.sub(r",(?=[)\]}])", "", text).rstrip(",")


def same_but_for_layout(h):
    if not h.removed or not h.added or plain(h.removed) != plain(h.added):
        return False
    if not h.path.endswith(".py"):
        return True
    # In Python the indentation decides what a line belongs to. Lines that were wrapped or joined can be compared at their start only.
    old, new = ([len(line) - len(line.lstrip()) for line in side if line.strip()] for side in (h.removed, h.added))
    return old == new if len(old) == len(new) else old[:1] == new[:1]


def is_code(path):
    return path.endswith((".py", ".toml", *SCRIPTS)) and not path.startswith(TESTS) and not generated(path)


def generated(path):
    return next((g for g in GENERATED if path.startswith(g)), None)


def shown(path):
    """A path for the text. Its characters come from the pull request, so none of them may end the code span or the line."""
    return "`" + re.sub(r"[`\x00-\x1f\x7f]", "?", path) + "`"


def places(counts):
    """The files with the most of something, for a sentence."""
    named = [f"{shown(path)} ({n})" for path, n in counts.most_common(3)]
    return ", ".join(named) + (f" and {len(counts) - 3} more" if len(counts) > 3 else "")


def look(hunks, paths, old_text, new_text):
    """What stands out, as sentences. paths are all changed files; the functions give a file before and after the change."""
    found, prose = [], {}
    reworded, reformatted, code, tests = Counter(), Counter(), Counter(), 0
    taken_out, put_in = Counter(), Counter()

    def only_prose(h):
        for side, text, start, lines in (("old", old_text, h.old, h.removed), ("new", new_text, h.new, h.added)):
            if any(line.strip() for line in lines):
                if (h.path, side) not in prose:
                    prose[h.path, side] = prose_lines(h.path, text(h.path))
                if not all(n in prose[h.path, side] or not line.strip() for n, line in enumerate(lines, start)):
                    return False
        return True

    for h in hunks:
        layout = same_but_for_layout(h) and not generated(h.path)
        if layout:
            reformatted[h.path] += len(h.removed)
        if h.path.startswith(TESTS):
            tests += 0 if generated(h.path) else sum(1 for line in h.added if line.strip())
        elif is_code(h.path):
            if only_prose(h):
                if h.removed and h.added and not layout:
                    reworded[h.path] += len(h.removed)
                continue
            code[h.path] += max(sum(1 for line in side if line.strip()) for side in (h.removed, h.added))
            # What is on both sides of one hunk stayed where it was, for instance with another indentation
            old, new = (Counter(line.strip() for line in side if len(line.strip()) > 20) for side in (h.removed, h.added))
            taken_out += old - new
            put_in += new - old
    moved = sum((taken_out & put_in).values())

    if sum(reworded.values()) >= REWORDED_LINES:
        found.append(f"**Reworded:** {sum(reworded.values())} lines of comments or docstrings changed on their own, in {places(reworded)}. Did what they describe change?")
    if sum(reformatted.values()) >= REFORMATTED_LINES:
        found.append(f"**Reformatted:** {sum(reformatted.values())} lines differ only in their layout, in {places(reformatted)}.")
    if moved >= MOVED_LINES:
        found.append(f"**Moved:** {moved} lines of code were taken out in one place and put back in another.")
    total = sum(code.values())
    if total > CODE_LINES or len(code) > CODE_FILES:
        found.append(f"**Size:** about {total} lines of code in {len(code)} files, most in {places(code)}. Could it be split?")
    if tests >= TEST_LINES and total and tests > TESTS_PER_LINE * total:
        found.append(f"**Tests:** {tests} lines of tests for about {total} lines of code. Do all of them check something new?")
    if total and not any(p.startswith(TESTS) for p in paths) and any(n for p, n in code.items() if not p.endswith(".css")):
        found.append("**Tests:** code changed and no test did.")
    lonely = sorted({g for p in paths if (g := generated(p)) and not any(q.startswith(GENERATED[g]) and not generated(q) for q in paths)})
    if lonely:
        found.append("**Generated:** " + ", ".join(map(shown, lonely)) + " changed, but nothing that it is generated from.")
    sensitive = [shown(p) for p in paths if SENSITIVE.match(p)]
    if sensitive:
        found.append("**Sensitive:** " + ", ".join(sensitive[:5]) + (f" and {len(sensitive) - 5} more" if len(sensitive) > 5 else "") + ". Read these before the checks may run.")
    return found


def main(args):
    if len(args) != 2 or any(a.startswith("-") for a in args):
        print(__doc__)
        return 2
    base = git("merge-base", *args).strip()
    diff = ["-c", "core.quotePath=false", "diff", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv"]
    hunks = parse(git(*diff, "-U0", base, args[1]))
    paths = git(*diff, "--name-only", "-z", base, args[1]).split("\0")[:-1]
    for sentence in look(hunks, paths, *(lambda path, commit=commit: git("show", f"{commit}:{path}") for commit in (base, args[1]))):
        print(f"- {sentence}")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
