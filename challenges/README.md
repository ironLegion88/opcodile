# Challenges

A challenge is a small task with tests. The learner writes a program; Opcodile runs it on values that the tests set, and says in one sentence what is wrong, and on which line.

You can write one if you know the assembly language. You do not need to know how Opcodile works, or Python.

## Write one

You need a copy of this repository and Python 3.11 or later, and nothing else. Run the commands from the root of the repository; if `python` is not found, try `python3`.

1. Copy the folder `mips32/sum-array` and give it the name of your challenge, such as `mips32/double`. That name is its `id`.
2. Change `challenge.toml`: the task, the hints and the tests. [The format](../docs/spec/challenge-v1.md) has an example and a table of every key.
3. Write `solution.s`, which passes, and `starter.s`, which the learner begins with.
4. Write a `wrong-*.s` for each mistake that you expect, and delete those of `sum-array`. The first line names the test that it fails.
5. Add the id to `mips32/sets.toml`, where learners should meet it.
6. See what a learner would read:

   ```
   python tools/challenges.py try double challenges/mips32/double/wrong-sign.s
   ```

7. Let the tool check everything, and write what the pages need:

   ```
   python tools/challenges.py gen
   python tools/challenges.py check
   ```

## What makes a good one

- **One idea.** If `teaches` needs two sentences, make two challenges.
- **A brief that says everything that is checked**: where the values are when the program starts, where the result goes, and what happens with an empty array or a negative number. Learners who are used to whole programs do not expect that a test sets the registers.
- **A first test that is easy to follow by hand**, because the learner steps through it. The case that people forget comes after it, as a `hidden` test.
- **A test with other values and another result**, so that a program with the values of the first one typed in fails.
- **Messages that help.** Read what `try` says about your wrong programs. If a sentence would not help you, change the test.

## Grade a class

Send a link such as `https://opcodile.ironlegion88.workers.dev/?challenge=sum-array`. Learners solve the challenge, press "Save result" and hand in the file. Put the files in a folder, in folders for each learner if you like, and run

```
python tools/challenges.py grade FOLDER --csv results.csv
```

It runs every program again and ignores what a file says about its own result. The table has a line for each file: the challenge, whether it is solved, how many tests pass, what it costs, and the first mistake. It does not show who wrote a program, or with whose help.

### With a challenge of your own

The challenges of the site are for practice: their solutions are in this repository, and the site shows them to everybody who has solved one. For work that counts, write a challenge in [a file of your own](../docs/spec/challenge-v1.md#a-file-of-your-own) and give learners that file. They open it on the Practice page. Then grade with it:

```
python tools/challenges.py grade FOLDER --challenge my-challenge.toml --csv results.csv
```

Learners can read every test in the file that you give them. If some tests should stay unknown, grade with another file that has the same `id` and more tests.

## Send it

[CONTRIBUTING.md](../CONTRIBUTING.md) says how. Challenges are published under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), so send only your own.
