# Challenge format, version 1 (draft)

A challenge is a task with tests: it says what a program finds in memory and registers, and what must be there when the program has ended. Opcodile runs the program and says in one sentence what is wrong, and on which line.

Read this if you want to write a challenge. You need to know the assembly language, and no other programming. The format is a draft: until somebody who did not design it has written a challenge with this page alone, keys can still change.

`backend/challenge.py` reads and checks challenges. The page, the command line and CI all use it, so they always agree.

## An example

`challenges/mips32/double/challenge.toml`:

```toml
format = 1
id = "double"
version = 1
isa = "mips32"
title = "Twice as much"
topic = "Basics"
level = "Start here"
teaches = "An instruction can use the same register twice."
brief = '''
When your program starts, `$a0` holds a number. Leave twice that number in `$s0`.
'''
hints = ["Which instruction adds two registers?"]

[[test]]
name = "a small number"
registers = { "$a0" = 21 }
registers_after = { "$s0" = 42 }

[[test]]
name = "a negative number"
hidden = true
registers = { "$a0" = -3 }
registers_after = { "$s0" = -6 }

[[solution]]
file = "solution.s"
name = "One addition"
```

`solution.s`, beside it:

```asm
.text
    addu  $s0, $a0, $a0
```

A learner who writes `addiu $s0, $a0, 21` passes the first test and reads for the second: "`$s0` is 18, expected -6."

## Files

```
challenges/mips32/sets.toml       which challenges are listed together, and in what order
challenges/mips32/double/
    challenge.toml                the task
    starter.s                     what the learner begins with
    solution.s                    a program that passes; there can be several, each with a [[solution]]
    wrong-sign.s                  optional: a program that must fail
```

All of them are UTF-8. The first line of a `wrong-*.s` is a comment that names the test it fails: `# fails: a negative number`. Write one for each mistake that you expect. It shows that your tests catch it.

`sets.toml`:

```
format = 1
retired = []                      # ids of challenges that are gone

[[set]]
id = "practice"
title = "Practice"
challenges = ["double"]
```

Each challenge is in exactly one set.

`python tools/challenges.py try double my-program.s` says what the page would say about a program, and what each test costs. `python tools/challenges.py check` checks every rule on this page, and `gen` writes the file that the pages read. Both need Python 3.11 or later and nothing else.

## The task

| Key | | Meaning |
|---|---|---|
| `format` | required | `1` |
| `id` | required | the name of the folder: lower-case words of letters and digits joined by `-`. It is in links and in saved work, so it never changes and is never used again |
| `version` | required | the challenge's own version, from 1. Raise it when the task, a test or a goal changes, but not for a better wording of the same task |
| `isa` | required | the instruction set, which is the name of the folder above |
| `title` | required | |
| `topic` | required | one of those of the examples: `Basics`, `Procedures & stack`, `Memory & cache`, `Pipeline`, `Floating point`, `Console I/O` |
| `level` | required | `Start here`, `Core` or `Deeper` |
| `teaches` | required | the one idea, in one sentence. Learners see it after solving |
| `brief` | required | the task: paragraphs, lines that begin with `- `, and code in backquotes. Nothing else is markup. Say where the values are, and that they are there when the program starts |
| `hints` | | a list of texts, from general to specific |
| `guide` | | the id of a guide on the Learn page: `calls` (procedure calls and the stack), `stepping`, `console` or `figure` (the datapath figure) |
| `routine` | | a label. Every test then calls it. Without it, every test runs the program from its start |
| `stop_after` | | the instructions after which a test is stopped, 20,000 or fewer |
| `starter` | | only in [a file of your own](#a-file-of-your-own): what the learner begins with. In this repository it is `starter.s` |
| `[timing]` | | the machine that cycles are counted on: see [The machine](#the-machine) |
| `[[test]]` | required | one or more, the simplest first |
| `[[goal]]` | | limits on what a test may cost |
| `[[solution]]` | required | one or more: `file`, `name`, and optionally `about`, a text, and `show = "never"` if the page may show what it costs but not its text. Learners see them after solving, with what each costs in the test of the first goal, or else in the first test |

A key that is not on this page is an error.

**Solved** means that everything the file asks for is met. In version 1 that is every test and every goal.

### The machine

`[timing]` describes the pipeline and the caches, as the settings on the pages do. What you leave out has its default.

| Key | Values | Default |
|---|---|---|
| `forwarding` | `true` or `false` | `true` |
| `predictor` | `"not-taken"`, `"taken"`, `"1bit"` or `"2bit"` | `"not-taken"` |
| `branch_stage` | the stage that decides branches: `"ID"`, `"EX"` or `"MEM"` | `"ID"` |
| `ex_cycles` | `multiply` and `divide`: the cycles that integer multiplications and divisions take, 1 to 100 | 1 and 1 |
| `l1d`, `l1i` | the data cache and the instruction cache, each a table with the keys below | |

| Key of a cache | Values | Default |
|---|---|---|
| `size` | bytes, a power of two from 4 to 262,144 | 4096 |
| `block` | bytes, a power of two from 4 | 16 |
| `assoc` | the ways, 1 to 256; 1 is a direct-mapped cache | 2 |
| `replacement` | `"lru"`, `"fifo"` or `"random"` | `"lru"` |
| `miss_penalty` | the cycles that a miss takes, 0 to 1000 | 0 |
| `write_policy` | only for `l1d`: `"write-back"` or `"write-through"` | `"write-back"` |

```toml
[timing]
branch_stage = "EX"
l1d = { size = 256, assoc = 1, miss_penalty = 20 }
```

With a miss penalty of 0, misses are counted and cost nothing.

## A test

| Key | Before the test |
|---|---|
| `name` | required, different for each test |
| `hidden` | `true` shows only the name until the test fails. It is for teaching, not for secrets: everything the page has can be read |
| `data` | blocks of memory by name. The simulator places them |
| `labels` | values for labels in the learner's own data, such as an array that the starter reserves. A value has to fit before the next label |
| `registers` | without `routine`: general registers by name |
| `args` | with `routine`: the arguments in order, as many as go in registers |
| `input` | the lines typed at the console |

| Key | After it |
|---|---|
| `returns` | with `routine`: the value it returns |
| `registers_after` | without `routine`: general registers by name |
| `data_after` | blocks of `data`, by name |
| `labels_after` | labels of the learner's own data |
| `output` | everything the program printed |

Every test needs at least one key of the second table.

### Values

- **In memory** a list is words, `"text"` is its ASCII characters and a zero byte, and `{ bytes = [1, 2] }` is bytes. `data` also takes `{ space = 32 }`, 32 bytes whose values nobody may count on. `labels` and `labels_after` also take a single number, which is one word.
- **A word** is a number or an address: `"@numbers"` is where the block `numbers` begins, and `"@numbers+8"` is 8 bytes further. In registers, `args` and `returns` too.
- **Numbers** are compared as 32 bits, so `-1` and `0xffffffff` are the same.
- **`output`** is the whole text with every prompt, so the brief has to say exactly what to print. What the person typed is not part of it. Spaces at the end of a line and empty lines at the end do not count.

`data.numbers = [1, 2, 3]` puts each block on a line of its own. `data = { numbers = [1, 2, 3] }` means the same, but a table in braces has to stand on one line.

### Rules that hold without being written

1. **A block keeps every byte that `data_after` does not name**, also the rest of a block of which it names only the beginning. A program may change its own labels as it likes.
2. **Memory that belongs to nobody is not touched.** The 64 bytes before and behind each block are off limits for reading and writing, whatever is there. Reading to the end of a block's last word is allowed. What a system call reads is not checked: a text that is printed without its zero byte goes on with `Z`, so compare the `output`.
3. **A general register that the test does not set holds a wrong value**, `0xbad…`, except the zero register and the stack, global and frame pointers. Nothing can count on a 0 there. Floating-point registers, `HI` and `LO` begin with 0.
4. **A routine** returns, gives back the saved registers and the three pointers, and does not write at or above the stack pointer that it was given.
5. **A program** ends with a system call or after its last line. Returning from it with `jr $ra` fails the test.
6. **A result cannot stand in a register that ending a program needs.** `li $v0, 10` overwrites `$v0`, so `registers_after` refuses `$v0` and `$a0`.
7. **An exception fails the test**, and so does a line of input that the program asks for and the test does not have, or that the program refuses. Lines that nobody reads are no mistake.
8. **A test ends** after `stop_after` instructions, or when it has printed more than 100,000 characters.
9. **Random numbers and the time are the same each time.** Random numbers start from the seed 0. The clock says 0 at the first look, and one millisecond more at each later one.

### What a failed test says

What is wrong, where it is known on which line, and what was expected. Learners who are used to whole programs type the values of the first test into their own, because they do not know that a test puts them there before the program starts. So if a result is wrong, the check also says

- that the program replaces a value that the test put in a register before anything has read it, and works with its own, and on which line. It says this too if the program uses memory beside a block;
- that the program reads none of the registers that the test set;
- that it reads fewer lines than the test types;
- that it prints a register that nobody set, if the output is wrong. An exception says so as well if the instruction uses such a register.

None of this helps if every test passes: a program with the values of the first test typed in fails only where another test has other values and another result.

## A goal

`try` says what your solution costs; leave some room above that, for programs that solve the task in another way. A goal has a `name`, the name of a `test`, and one or more of `instructions`, `cycles` and `stalls`, each the most that the test may take. `cycles` and `stalls` need `[timing]`.

```toml
format = 1
id = "add-pairs"
version = 1
isa = "mips32"
title = "No waiting"
topic = "Pipeline"
level = "Core"
teaches = "An instruction that uses a loaded word right after the load waits for a cycle."
brief = '''
`pair(numbers)` adds two words in memory and returns the sum. Write it so that the pipeline never waits for a load.
'''
routine = "pair"

[timing]
forwarding = true

[[test]]
name = "3 and 4"
data.numbers = [3, 4]
args = ["@numbers"]
returns = 7

[[goal]]
name = "No stalls"
test = "3 and 4"
stalls = 0

[[solution]]
file = "solution.s"
name = "Something useful in between"
```

```asm
.text
pair:
    lw    $t0, 0($a0)
    lw    $t1, 4($a0)
    move  $v0, $t0
    addu  $v0, $v0, $t1
    jr    $ra
```

There is no goal on cycles per instruction, because adding useless instructions lowers it.

## A file of your own

A challenge that only your learners should get needs no folder and no copy of this repository for them. It is one file, in the format of this page, and its name ends with `.toml`:

```toml
format = 1
id = "cs101-week-3-double"
version = 1
isa = "mips32"
title = "Twice as much"
topic = "Week 3"
level = "Core"
teaches = "An instruction can use the same register twice."
brief = "When your program starts, `$a0` holds a number. Leave twice that number in `$s0`."
starter = '''
# At the start $a0 holds a number
# Leave twice that number in $s0
.text

'''

[[test]]
name = "a small number"
registers = { "$a0" = 21 }
registers_after = { "$s0" = 42 }
```

Learners open it with "Open a challenge file…" on the Practice page, or with "Open a file…" in the program menu. The browser keeps it until they remove it, and it works like the challenges of the site.

- **`id`** is the name of the challenge in the browser and in the files that are handed in. Begin it with the name of your course: a second file with the same id takes the place of the first one, and one of the site's own ids is refused.
- **`version`**: raise it when you change a test or a goal, and hand the file out again. The learner's program stays.
- **`topic` and `level`** can be any text here.
- **`starter`** can be left out. Then learners begin with an empty program.
- **Leave `[[solution]]` out.** The page does not show it, but anybody can read the file, also the values of a `hidden` test. To grade with tests that nobody knows, keep a second file with the same `id` and more tests, and give that one to `grade`.

`python tools/challenges.py try my-challenge.toml my-program.s` says what the page would say.

## Saved programs

"Save result" on the page writes the learner's program as it is, and behind its last line, so that line numbers stay right, what the check said about it:

```asm
# --- Opcodile result 1
# challenge: mips32/sum-array, version 2
# checked: 3 of 3 tests passed; 17 instructions
```

The `#` is the comment sign of the instruction set. The last line that says `Opcodile result` and a number begins the block, and the comment lines right after it belong to it. A reader takes only `challenge:` from it, with the instruction set, the id and the version, and ignores lines that it does not know. When the page opens such a file, it takes these three lines away and leaves every other.

The file proves nothing: anybody can edit it. So whoever grades it checks the program again:

```
python tools/challenges.py grade FOLDER --csv results.csv
```

This checks every `.s` and `.asm` file in the folder and in the folders in it, in the same way as the page. `--challenge sum-array` says which challenge the files are for, if they do not say so themselves or if it has to be this one; `--challenge my-challenge.toml` takes [a file of your own](#a-file-of-your-own). `--csv` writes over an earlier table of results, and over no other file.

## What `check` refuses

Besides what breaks a rule above:

- a solution that fails a test or a goal, or that takes more than a quarter of `stop_after`. A solution of a challenge without `routine` runs twice, the second time with the lines added that end a program, so a goal on instructions has to leave room for them;
- a starter that passes already;
- a `wrong-*.s` that passes the test it names, or that does not run at all;
- a challenge in no set or in two, an id in a set that does not exist, and an id that is in `retired`;
- a generated file that is out of date. It has what each solution costs, measured and never typed.

## Versions

`format` changes when the meaning of an existing key does. Version 1 may gain optional keys, and such a key may make a required one optional in the files that use it. A file without new keys always keeps its meaning.

`version` belongs to a challenge. Work that was solved at version 1 stays solved.
