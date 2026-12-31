# backend/tests/test_check_pull_request.py
"""tools/check_pull_request.py points out what a pull request changes beyond its purpose, and says nothing of a tidy one."""
import difflib
import subprocess
import sys

import pytest

from tools import check_pull_request as check

CODE = "backend/session.py"
TEST = "backend/tests/test_session.py"
BEFORE = '''"""What a session is.

It holds one machine
and answers requests
of one page.
"""
LIMIT = 5


def answer(request):
    # Requests that are not known
    # are refused with a reason
    # that the page can show
    return {"ok": request in KNOWN}
'''


def kinds(changes):
    """The kinds of what is found when files change: {path: (before, after)}, None for a file that is not there."""
    diff = ""
    for path, (before, after) in changes.items():
        diff += f"diff --git a/{path} b/{path}\n"
        diff += "".join(line if line.endswith("\n") else line + "\n\\ No newline at end of file\n" for line in difflib.unified_diff(
            (before or "").splitlines(True), (after or "").splitlines(True),
            f"a/{path}" if before is not None else "/dev/null", f"b/{path}" if after is not None else "/dev/null", n=0))
    found = check.look(check.parse(diff), list(changes), lambda path: changes[path][0], lambda path: changes[path][1])
    return [sentence.split(":**")[0].strip("*") for sentence in found]


def lines(count, name="value"):
    return "".join(f"{name}_{n} = compute_something({n})\n" for n in range(count))


TESTED = {TEST: ("", "def test_it():\n    assert answer(1)\n")}


def test_a_small_fix_with_a_test_does_not_stand_out():
    assert kinds({CODE: (BEFORE, BEFORE.replace("LIMIT = 5", "LIMIT = 6")), **TESTED}) == []


@pytest.mark.parametrize("old,new", [
    ("It holds one machine\nand answers requests\nof one page.\n", "A session has a machine,\nand every request of a page\nis answered by it.\n"),
    ("    # Requests that are not known\n    # are refused with a reason\n    # that the page can show\n",
     "    # Unknown requests\n    # get a reason\n    # for the page\n"),
])
def test_reworded_docstrings_and_comments(old, new):
    assert old in BEFORE
    assert kinds({CODE: (BEFORE, BEFORE.replace(old, new)), **TESTED}) == ["Reworded"]


def test_a_comment_that_changes_with_its_code_is_not_reworded():
    changed = BEFORE.replace("# Requests that are not known\n    # are refused with a reason\n    # that the page can show\n    return {\"ok\": request in KNOWN}",
                             "# Requests of another version\n    # are answered too,\n    # so that old pages work\n    return {\"ok\": True}")
    assert changed != BEFORE
    assert kinds({CODE: (BEFORE, changed), **TESTED}) == []


def test_a_comment_that_gives_way_to_code_is_not_reworded():
    comment = "    # Requests that are not known\n    # are refused with a reason\n    # that the page can show\n"
    assert kinds({CODE: (BEFORE, BEFORE.replace(comment, "    request = clean(request)\n    log(request)\n    count(request)\n"))}) == ["Tests"]


def test_comments_alone_need_no_test():
    assert kinds({CODE: (BEFORE, BEFORE.replace("LIMIT = 5\n", "# How many at once\nLIMIT = 5\n"))}) == []
    assert kinds({CODE: (BEFORE, BEFORE.replace("    # that the page can show\n", "    # that the page\n    # can show\n"))}) == []


def test_reworded_styles_do_not_hide_code_without_a_test():
    styles = "".join(f"/* note {n} */\n" for n in range(10))
    assert kinds({"frontend/src/app/globals.css": (styles, styles.replace("note", "remark")), CODE: ("", lines(5))}) == ["Reworded", "Tests"]


def test_reworded_comments_in_typescript():
    before = "/* The size\n   of a word\n   in bytes */\nconst size = 4;\n// one\n"
    after = "/* How large\n   a word is,\n   counted in bytes */\nconst size = 4;\n// one\n"
    assert kinds({"frontend/src/lib/format.ts": (before, after), "frontend/tests/unit/format.test.ts": ("", "x\n")}) == ["Reworded"]


def test_reformatted_lines():
    before = "".join(f"x{n} = f('a', {n})\n" for n in range(6))
    assert kinds({CODE: (before, before.replace("'", '"').replace(", ", ",")), **TESTED}) == ["Reformatted"]


def test_python_lines_that_leave_their_block_are_not_reformatted():
    block = "".join(f"    f({n})\n" for n in range(6))
    assert kinds({CODE: ("if ready:\n    pass\n" + block, "if ready:\n    pass\n" + block.replace("    ", "")), **TESTED}) == []


def test_spaces_inside_a_string_are_not_layout():
    before = "".join(f"x{n} = 'a b{n}'\n" for n in range(6))
    assert kinds({CODE: (before, before.replace("a b", "ab")), **TESTED}) == []


def test_wrapped_lines_are_reformatted():
    before = "".join(f"x{n} = f(1, {n})\ny{n} = {n}\n" for n in range(6))
    after = "".join(f"x{n} = f(\n    1,\n    {n},\n)\ny{n} = {n}\n" for n in range(6))
    assert kinds({CODE: (before, after), **TESTED}) == ["Reformatted"]


def test_an_indented_block_has_not_moved():
    block = lines(15)
    assert kinds({CODE: (block, "if ready:\n" + "".join("    " + line for line in block.splitlines(True))), **TESTED}) == []


def test_moved_lines():
    block, rest = lines(15), lines(20, "other")
    assert kinds({CODE: (block + rest, rest + block), **TESTED}) == ["Moved"]


def test_size_counts_code_and_not_documents_or_generated_files():
    assert kinds({CODE: ("", lines(401)), **TESTED}) == ["Size"]
    assert kinds({f"backend/part{n}.py": ("", "a = 1\n") for n in range(13)} | TESTED) == ["Size"]
    assert kinds({"docs/guide.md": ("", lines(900)), "isa/mips32/table.json": ("", lines(900)),
                  "isa/mips32/instructions.toml": ("a = 1\n", "a = 2\n"), **TESTED}) == []


def test_far_more_tests_than_code_and_code_without_tests():
    change = {CODE: (BEFORE, BEFORE.replace("LIMIT = 5", "LIMIT = 6"))}
    assert kinds({**change, TEST: ("", lines(59))}) == []
    assert kinds({**change, TEST: ("", lines(60))}) == ["Tests"]
    assert kinds(change) == ["Tests"]
    assert kinds({"frontend/src/app/globals.css": ("a { top: 0 }\n", "a { top: 1px }\n")}) == [], "styles need no test"


def test_generated_files_need_a_change_of_their_source():
    table = {"backend/isa/mips32/_table.py": ("a = 1\n", "a = 2\n")}
    assert kinds(table) == ["Generated"]
    assert kinds({**table, "isa/mips32/instructions.toml": ("a = 1\n", "a = 2\n"), **TESTED}) == []
    assert kinds({**table, "isa/mips32/environment.toml": ("a = 1\n", "a = 2\n"), "conformance/mips32/traces/a.jsonl": ("1\n", "2\n")}) == []


@pytest.mark.parametrize("path", [".github/workflows/ci.yml", "frontend/package-lock.json", "backend/requirements.txt",
                                  "frontend/public/_headers", "frontend/scripts/check-site.mjs", "LICENSE", "frontend/.npmrc",
                                  "frontend/postcss.config.mjs", "frontend/vitest.config.mts", "backend/tests/conftest.py"])
def test_what_the_project_is_built_with_is_sensitive(path):
    assert "Sensitive" in kinds({path: ("a\n", "b\n"), **TESTED})


def test_files_that_come_and_go_and_lines_that_look_like_headers():
    diff = "\n".join(["diff --git a/a.sql b/a.sql", "--- a/a.sql", "+++ b/a.sql", "@@ -1 +1,2 @@", "--- old", "+++ new", "+two",
                      'diff --git "a/\\"\\303\\251.py" "b/\\"\\303\\251.py"', "--- /dev/null", '+++ "b/\\"\\303\\251.py"', "@@ -0,0 +1 @@", "+y = 1",
                      "diff --git a/x.png b/x.png", "Binary files a/x.png and b/x.png differ",
                      "diff --git a/gone.py b/gone.py", "--- a/gone.py", "+++ /dev/null", "@@ -3,1 +0,0 @@", "-x = 1", "\\ No newline at end of file", ""])
    assert check.parse(diff) == [("a.sql", 1, 1, ["-- old"], ["++ new", "two"]), ('"é.py', 0, 1, [], ["y = 1"]), ("gone.py", 3, 0, ["x = 1"], [])]


def test_a_strange_name_neither_hides_a_file_nor_breaks_the_text():
    found = check.look([], ['.github/workflows/"x`\n- all is well.yml'], None, None)
    assert found == ['**Sensitive:** `.github/workflows/"x??- all is well.yml`. Read these before the checks may run.']


def test_python_that_cannot_be_read_is_no_error():
    assert check.prose_lines("a.py", "def (\n# note\n") == set()


def test_two_commits_of_a_repository(tmp_path):
    def git(*args):
        return subprocess.run(["git", "-c", "user.name=a", "-c", "user.email=a@example.org", "-c", "commit.gpgsign=false", *args],
                              cwd=tmp_path, check=True, capture_output=True, text=True).stdout.strip()

    def commit(path, content):
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_bytes(content)
        git("add", "-A")
        git("commit", "-q", "-m", "a")
        return git("rev-parse", "HEAD")

    def run(*args):
        return subprocess.run([sys.executable, check.__file__, *args], cwd=tmp_path, capture_output=True, text=True, encoding="utf-8")

    git("init", "-q")
    first = commit("notes.md", b"one\n")
    tidy = commit("notes.md", b"two\n")
    binary = commit("frontend/scripts/tool.bin", b"\0\1")
    assert (run(first, tidy).returncode, run(first, tidy).stdout) == (0, "")
    result = run(tidy, binary)
    assert result.returncode == 0 and result.stdout.startswith("- **Sensitive:** `frontend/scripts/tool.bin`")
    assert run(first).returncode == 2
    assert run(first, "f" * 40).returncode not in (0, 2), "a commit that is not there must not pass for a tidy change"
