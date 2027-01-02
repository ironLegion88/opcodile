"""tools/challenges.py: the challenges of the repository are right, and each of its rules finds what breaks it."""
import csv
import io
import shutil
import sys
from pathlib import Path

import pytest

pytest.importorskip("tomllib")
from backend.timing_model import BRANCH_STAGES, PREDICTORS, REPLACEMENTS, WRITE_POLICIES, default_config  # noqa: E402
from tools import challenges  # noqa: E402

GOOD = """\
format = 1
id = "double"
version = 1
isa = "mips32"
title = "Twice"
topic = "Basics"
level = "Core"
teaches = "Something."
brief = "Do it."
[[test]]
name = "a number"
registers = { "$a0" = 21 }
registers_after = { "$s0" = 42 }
[[solution]]
file = "solution.s"
name = "One"
"""
SETS = 'format = 1\n[[set]]\nid = "practice"\ntitle = "Practice"\nchallenges = ["double"]\n'
SOLUTION = ".text\naddu $s0, $a0, $a0\n"


def test_the_challenges_of_the_repository():
    found, count = challenges.check()
    assert found == [] and count >= 2


@pytest.fixture
def folder(tmp_path):
    """A right challenge in a folder of its own."""
    place = tmp_path / "mips32" / "double"
    place.mkdir(parents=True)
    (tmp_path / "mips32" / "sets.toml").write_text(SETS, encoding="utf-8")
    for name, content in (("challenge.toml", GOOD), ("starter.s", ".text\n"), ("solution.s", SOLUTION),
                          ("wrong-once.s", "# fails: a number\nmove $s0, $a0\n")):
        (place / name).write_text(content, encoding="utf-8")
    sets, entries, problems = challenges.read_folder(place.parent)
    assert problems == []
    (tmp_path / "made.ts").write_text(challenges.render("mips32", sets, entries), encoding="utf-8")
    return place


def found(folder):
    root = folder.parents[1]
    return challenges.check(root, lambda isa: root / "made.ts")[0]


def test_a_right_challenge(folder):
    assert found(folder) == []


@pytest.mark.parametrize("file, old, new, message", [
    ("challenge.toml", '"double"', '"other"', "mips32/double: id: must be 'double', as the folder is called"),
    ("challenge.toml", 'level = "Core"', "", "mips32/double: the challenge: level must be there"),
    ("challenge.toml", 'level = "Core"', "level = Core", "mips32/double: Invalid value"),
    ("challenge.toml", 'level = "Core"', 'level = "Easy"', "mips32/double: level: must be one of Start here, Core, Deeper"),
    ("challenge.toml", '"Basics"', '"Caches"', "mips32/double: topic: must be one of Basics, Procedures & stack,"),
    ("challenge.toml", "version = 1", 'version = 1\nstarter = ".text"', "mips32/double: starter: here it is the file starter.s"),
    ("challenge.toml", "42", "43", "mips32/double: solution.s does not pass 'a number': `$s0` is 42, expected 43."),
    ("challenge.toml", "version = 1", "version = 1\nstop_after = 3", "solution.s takes"),
    ("challenge.toml", "solution.s", "best.s", "the file best.s is missing"),
    ("starter.s", ".text", "addu $s0, $a0, $a0", "starter.s passes already"),
    ("wrong-once.s", "move $s0, $a0", "addu $s0, $a0, $a0", "wrong-once.s passes 'a number', which it should fail"),
    ("wrong-once.s", "move $s0, $a0", "move $s0", "wrong-once.s does not run at all"),
    ("wrong-once.s", "a number", "another", "wrong-once.s: there is no test 'another'"),
    ("wrong-once.s", "# fails: a number", "# wrong", "wrong-once.s: the first line must be a comment that names a test"),
    ("starter.s", ".text", ".text # begin", "made.ts of mips32 is out of date"),
    ("../sets.toml", '["double"]', '["double", "double"]', "'double' is twice in 'practice'"),
    ("../sets.toml", '["double"]', '["double", "triple"]', "set 'practice': there is no challenge 'triple'"),
    ("../sets.toml", "format = 1", 'format = 1\nretired = ["double"]', "'double' is retired"),
    ("../sets.toml", "format = 1", "format = 2", "format must be 1"),
    ("../sets.toml", 'title = "Practice"', "", "a [[set]] has id, title and challenges, and nothing else"),
    ("../sets.toml", SETS[11:], SETS[11:] + SETS[11:].replace("practice", "more"), "'double' is in 'practice' and in 'more'"),
])
def test_what_breaks_a_rule(folder, file, old, new, message):
    path = folder / file
    text = path.read_text(encoding="utf-8")
    assert old in text
    path.write_text(text.replace(old, new, 1), encoding="utf-8")
    assert message in "\n".join(found(folder))


def test_other_files_and_challenges_in_no_set(folder):
    (folder / "notes.txt").write_text("", encoding="utf-8")
    assert "notes.txt is no file of a challenge" in "\n".join(found(folder))
    (folder / "notes.txt").unlink()
    shutil.copytree(folder, folder.parent / "triple")
    path = folder.parent / "triple" / "challenge.toml"
    path.write_text(path.read_text(encoding="utf-8").replace('"double"', '"triple"'), encoding="utf-8")
    assert "mips32/sets.toml: 'triple' is in no set" in found(folder)


@pytest.mark.parametrize("file", ["challenge.toml", "starter.s", "solution.s", "wrong-once.s"])
def test_files_of_a_challenge_are_utf8(folder, file):
    path = folder / file
    content = path.read_bytes().replace(b"\r\n", b"\n")
    path.write_bytes(b"\xef\xbb\xbf" + content.replace(b"\n", b"\r\n"))     # as Notepad may save it
    assert found(folder) == []
    path.write_bytes(content + b"\n# caf\xe9\n")
    assert found(folder) == [f"mips32/double: {file} is not UTF-8: save it with that encoding"]


def test_a_goal_leaves_room_for_the_lines_that_end_a_program(folder):
    """A learner who ends the program with a system call takes two instructions more than one who does not."""
    path = folder / "challenge.toml"
    path.write_text(GOOD + '[[goal]]\nname = "short"\ntest = "a number"\ninstructions = 3\n', encoding="utf-8")
    assert [line for line in found(folder) if "out of date" not in line] == []
    path.write_text(path.read_text(encoding="utf-8").replace("= 3\n", "= 2\n"), encoding="utf-8")
    assert ("mips32/double: solution.s, with the lines that end a program added, does not pass 'a number': "
            "3 instructions, at most 2.") in found(folder)


def test_a_solution_can_end_with_its_data(folder):
    (folder / "solution.s").write_text(".text\naddu $s0, $a0, $a0\n.data\nx: .word 1\n", encoding="utf-8")
    assert [line for line in found(folder) if "out of date" not in line] == []      # the pages have the text before


def test_try(capsys, tmp_path):
    program = tmp_path / "mine.s"
    program.write_text("li $s0, 4", encoding="utf-8")
    assert challenges.main(["try", "sum-array", str(program)]) == 1
    assert capsys.readouterr().out == ("passed  three numbers\n        1 instruction\n" + "".join(
        f"FAILED  {name}: `$s0` is 4, expected {expected}. The test puts values in `$a0` and `$a1` before the program starts, and the program "
        "reads none of them.\n        1 instruction\n" for name, expected in (("five numbers", 49), ("an empty array", 0))))
    program.write_bytes(b"\xef\xbb\xbf.text\nli $s0, 4")      # with a mark, as from Notepad
    assert challenges.main(["try", "sum-array", str(program)]) == 1 and "passed  three numbers" in capsys.readouterr().out
    program.write_bytes(b"# caf\xe9\n.text\nli $s0, 4")        # not UTF-8
    assert challenges.main(["try", "sum-array", str(program)]) == 1 and "passed  three numbers" in capsys.readouterr().out
    solution = challenges.CHALLENGES / "mips32" / "by-rows" / "solution.s"
    assert challenges.main(["try", "by-rows", str(solution)]) == 0
    assert "666 instructions, 1,445 cycles, 8 stalls" in capsys.readouterr().out
    assert challenges.main(["try", "mips32/none", str(program)]) == 2


def test_try_with_a_challenge_of_ones_own(capsys, folder):
    for name in ("starter.s", "solution.s"):
        (folder / name).unlink()
    own = folder / "challenge.toml"
    own.write_text(GOOD[:GOOD.index("[[solution]]")].replace("Basics", "Week 3").replace("version = 1", 'version = 1\nstarter = ".text"'), encoding="utf-8")
    assert challenges.main(["try", str(own), str(folder / "wrong-once.s")]) == 1
    assert capsys.readouterr().out.startswith("FAILED  a number: `$s0` is 21, expected 42.")
    own.write_text("id = \nversion = 1", encoding="utf-8")
    assert challenges.main(["try", str(own), str(folder / "wrong-once.s")]) == 2 and "line 1" in capsys.readouterr().err
    assert challenges.main(["try", str(folder / "none.toml"), str(folder / "wrong-once.s")]) == 2


def test_it_writes_where_the_pages_read():
    assert challenges.generated_path("mips32") == Path(challenges.ROOT) / "frontend/src/isa/mips32/challenges.generated.ts"


def test_the_pages_get_the_text_of_a_solution_unless_it_says_never(folder):
    made = challenges.Entry(folder).generated()
    assert made["solutions"] == [(folder / "solution.s").read_text(encoding="utf-8")] and len(made["costs"]) == 1
    file = folder / "challenge.toml"
    file.write_text(file.read_text(encoding="utf-8").replace('file = "solution.s"', 'file = "solution.s"\nshow = "never"'), encoding="utf-8")
    made = challenges.Entry(folder).generated()
    assert made["solutions"] == [None] and len(made["costs"]) == 1


# --- grade -----------------------------------------------------------------------------------------------

SAVED = (Path(__file__).parent / "saved_sum_array.s").read_text(encoding="utf-8")      # as the page writes it, which its own tests check
WRONG = (challenges.CHALLENGES / "mips32" / "sum-array" / "wrong-empty.s").read_text(encoding="utf-8")


def graded(folder, *options):
    """(exit code, {file: row of the table})"""
    table = folder / "results.csv"
    code = challenges.main(["grade", str(folder), "--csv", str(table), *options])
    with table.open(encoding="utf-8-sig", newline="") as f:
        return code, {row["file"]: row for row in csv.DictReader(f)}


def hand_in(folder, **files):
    for name, content in files.items():
        place = folder / name
        place.mkdir()
        (place / "sum-array.s").write_bytes(content if isinstance(content, bytes) else content.encode())
    return folder


def test_grade_runs_every_program_again(tmp_path, capsys):
    lie = WRONG + SAVED[SAVED.index("# ---"):]
    code, rows = graded(hand_in(tmp_path, ana=SAVED, ben=lie, cem=SAVED.replace("\n", "\r\n")))
    assert code == 0 and set(rows) == {"ana/sum-array.s", "ben/sum-array.s", "cem/sum-array.s"}
    for name in ("ana", "cem"):
        row = rows[f"{name}/sum-array.s"]
        assert (row["solved"], row["tests passed"], row["tests"], row["message"], row["note"]) == ("yes", "3", "3", "", "")
        assert row["challenge"] == "mips32/sum-array" and int(row["instructions"]) > 0 and row["cycles"] == ""
    row = rows["ben/sum-array.s"]
    assert (row["solved"], row["tests passed"]) == ("no", "2") and row["message"].startswith("an empty array: ")
    assert "3 programs graded: 2 solved, 1 not. 0 files not graded" in capsys.readouterr().out


def test_the_saved_file_says_what_a_check_says():
    result = challenges.Entry(challenges.CHALLENGES / "mips32" / "sum-array").results(SAVED)
    assert [r["status"] for r in result] == ["passed"] * 3
    assert f"{result[0]['costs']['instructions']} instructions" in SAVED


def test_grade_says_which_files_it_cannot_grade(tmp_path):
    code, rows = graded(hand_in(tmp_path, bare=WRONG, gone=SAVED.replace("sum-array,", "no-such,"), binary=b"\0\1", up=SAVED.replace("sum-array,", "../sum-array,")))
    assert code == 1 and {row["solved"] for row in rows.values()} == {""}
    notes = {name.split("/")[0]: row["note"] for name, row in rows.items()}
    assert "--challenge" in notes["bare"] and "no challenge mips32/no-such" in notes["gone"] and "no plain text" in notes["binary"]
    assert "--challenge" in notes["up"]
    (tmp_path / "answer.docx").write_text("x", encoding="utf-8")
    (tmp_path / ".DS_Store").write_text("x", encoding="utf-8")
    _, rows = graded(tmp_path, "--challenge", "sum-array")
    assert "only .s and .asm files" in rows["answer.docx"]["note"] and ".DS_Store" not in rows and "results.csv" not in rows
    assert rows["bare/sum-array.s"]["solved"] == "no" and rows["gone/sum-array.s"]["solved"] == "yes"


def test_grade_with_a_challenge_of_ones_own(tmp_path, folder):
    (folder / "solution.s").unlink()    # only for the pages
    work = tmp_path / "work"
    work.mkdir()
    (work / "a.s").write_text(SOLUTION, encoding="utf-8")
    (work / "b.ASM").write_text(SAVED, encoding="utf-8")
    code, rows = graded(work, "--challenge", str(folder / "challenge.toml"))
    assert code == 0 and rows["a.s"]["solved"] == "yes" and rows["a.s"]["note"] == ""
    assert rows["b.ASM"]["solved"] == "no" and rows["b.ASM"]["note"] == "saved for mips32/sum-array"


def test_grade_writes_over_no_file_but_an_earlier_table(tmp_path, capsys):
    hand_in(tmp_path, ana=SAVED)
    program = tmp_path / "ana" / "sum-array.s"
    assert challenges.main(["grade", str(tmp_path), "--csv", str(program)]) == 2
    assert "the name of a program" in capsys.readouterr().err and program.read_text(encoding="utf-8") == SAVED
    program.write_bytes(b"")
    assert challenges.main(["grade", str(tmp_path), "--csv", str(program)]) == 2
    assert "the name of a program" in capsys.readouterr().err and program.read_bytes() == b""
    notes = tmp_path / "notes.txt"
    notes.write_text("Ana was ill", encoding="utf-8")
    assert challenges.main(["grade", str(tmp_path), "--csv", str(notes)]) == 2
    assert "no table of results" in capsys.readouterr().err and notes.read_text(encoding="utf-8") == "Ana was ill"
    notes.unlink()
    assert graded(tmp_path) == graded(tmp_path)


def test_grade_asks_less_of_a_challenge_than_check(tmp_path, folder):
    toml = folder / "challenge.toml"
    toml.write_bytes(b"\xef\xbb\xbf" + GOOD[:GOOD.index("[[solution]]")].replace("Basics", "Recursion").encode())
    (folder / "a.s").write_text(SOLUTION, encoding="utf-8")
    assert graded(folder, "--challenge", str(toml))[1]["a.s"]["solved"] == "yes"
    (folder / "a.s").unlink()
    (folder / "results.csv").unlink()
    assert any("topic: must be one of" in line for line in found(folder))
    toml.write_text(toml.read_text(encoding="utf-8-sig").replace("Recursion", "Basics"), encoding="utf-8")
    assert any("solution must be there" in line for line in found(folder))
    toml.write_bytes(GOOD.replace("Twice", "Doppelt f\u00fcr dich").encode("cp1252"))
    assert challenges.main(["grade", str(folder), "--challenge", str(toml)]) == 2


def test_the_specification_names_every_key_of_the_machine():
    spec = (Path(challenges.ROOT) / "docs" / "spec" / "challenge-v1.md").read_text(encoding="utf-8")
    config = default_config()
    for key in {*config, *config["ex_cycles"], *config["l1d"], *config["l1i"], *PREDICTORS, *BRANCH_STAGES, *REPLACEMENTS, *WRITE_POLICIES}:
        assert f"`{key}`" in spec or f'`"{key}"`' in spec, key


def test_grade_goes_on_after_a_program_that_breaks_the_simulator(tmp_path, monkeypatch):
    def check(self, n, real=challenges.Program.check):
        if "crash" in self.labels:
            raise ZeroDivisionError("boom")
        return real(self, n)
    monkeypatch.setattr(challenges.Program, "check", check)
    code, rows = graded(hand_in(tmp_path, a="crash: nop\n" + SAVED, b=SAVED))
    assert code == 1 and "ZeroDivisionError" in rows["a/sum-array.s"]["note"] and rows["b/sum-array.s"]["solved"] == "yes"


def test_grade_stops_as_the_page_does_and_shows_what_cycles_cost(tmp_path):
    cycles = (challenges.CHALLENGES / "mips32" / "no-stalls" / "solution.s").read_text(encoding="utf-8")
    block = SAVED[SAVED.index("# ---"):].replace("sum-array, version 2", "no-stalls, version 7")
    code, rows = graded(hand_in(tmp_path, loop=".text\nx: b x\n" + SAVED[SAVED.index("# ---"):], good=cycles + block))
    assert code == 0 and rows["loop/sum-array.s"]["tests passed"] == "0" and rows["loop/sum-array.s"]["message"]
    row = rows["good/sum-array.s"]
    assert row["solved"] == "yes" and int(row["cycles"]) >= int(row["instructions"]) and "version 7" in row["note"]


@pytest.mark.parametrize("source, found", [
    (SAVED, ("mips32", "sum-array", 2)),
    (SAVED + "\n", ("mips32", "sum-array", 2)),
    (SAVED.replace("# challenge", "# by: me\n# challenge"), ("mips32", "sum-array", 2)),    # a line that nobody knows yet
    (SAVED + SAVED.replace("sum-array, version 2", "swap, version 2"), ("mips32", "swap", 2)),  # the last one counts
    (SAVED + "addu $t0, $t0, $t0\n# challenge: mips32/swap, version 1\n", ("mips32", "sum-array", 2)),
    (SAVED.replace("# challenge", "nop\n# challenge"), None),        # no part of the block any more
    (SAVED.replace("# challenge: ", "# about: "), None),
    ("# about the Opcodile result 1\n", None),
])
def test_what_a_file_was_saved_for(source, found):
    assert challenges.saved_for(source) == found


def test_grade_writes_out_what_a_terminal_would_act_on(tmp_path, capsys):
    program = ".data\nt: .byte 27\n.ascii \"[1A[2K\"\n.byte 10, 0\n.text\nli $v0, 4\nla $a0, t\nsyscall\n"
    _, rows = graded(hand_in(tmp_path, ana=program), "--challenge", "read-and-add")
    shown = capsys.readouterr().out
    assert "\x1b" not in shown and "\\x1b[1A" in shown and "\\x1b[1A" in rows["ana/sum-array.s"]["message"]


def test_grade_goes_on_after_a_name_that_cannot_be_written(tmp_path, monkeypatch):
    assert challenges.plain("Jos\udce9/a.s") == "Jos\\udce9/a.s"       # as Linux names a file whose name is no UTF-8
    hand_in(tmp_path, **{"\u0905": SAVED})
    out = io.TextIOWrapper(io.BytesIO(), encoding="cp1252")
    monkeypatch.setattr(sys, "stdout", out)
    assert graded(tmp_path)[1]["\u0905/sum-array.s"]["solved"] == "yes"


def test_an_earlier_table_stays_until_there_is_a_new_one(tmp_path, monkeypatch):
    hand_in(tmp_path, a=SAVED, b=SAVED)
    _, before = graded(tmp_path)
    table = tmp_path / "results.csv"
    content = table.read_bytes()
    assert graded(tmp_path)[1] == before and table.read_bytes() == content

    def stop(*_):
        raise KeyboardInterrupt
    monkeypatch.setattr(challenges, "grade", stop)
    with pytest.raises(KeyboardInterrupt):
        graded(tmp_path)
    assert table.read_bytes() == content


def test_no_cell_is_a_formula(tmp_path):
    (tmp_path / "=1+1.s").write_text(SAVED, encoding="utf-8")
    assert "'=1+1.s" in graded(tmp_path)[1]


def test_grade_refuses_what_is_no_folder_or_no_challenge(tmp_path, capsys):
    for args in ([str(tmp_path / "none")], [str(tmp_path), "--challenge", "no-such"], [str(tmp_path), "--challenge", str(tmp_path / "none.toml")]):
        assert challenges.main(["grade", *args]) == 2
        assert capsys.readouterr().err
    assert challenges.main(["grade", str(tmp_path)]) == 1      # nothing there
