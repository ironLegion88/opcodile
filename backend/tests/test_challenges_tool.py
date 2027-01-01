"""tools/challenges.py: the challenges of the repository are right, and each of its rules finds what breaks it."""
import shutil
from pathlib import Path

import pytest

pytest.importorskip("tomllib")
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
    assert found(folder) == []


def test_try(capsys, tmp_path):
    program = tmp_path / "mine.s"
    program.write_text("li $s0, 4", encoding="utf-8")
    assert challenges.main(["try", "sum-array", str(program)]) == 1
    assert capsys.readouterr().out == "passed  three numbers\nFAILED  an empty array: `$s0` is 4, expected 0.\n"
    assert challenges.main(["try", "mips32/none", str(program)]) == 2


def test_it_writes_where_the_pages_read():
    assert challenges.generated_path("mips32") == Path(challenges.ROOT) / "frontend/src/isa/mips32/challenges.generated.ts"
