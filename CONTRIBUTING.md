# Contributing to Opcodile

Bug reports, ideas and pull requests are welcome. This page says how changes reach the project; the [README](README.md) explains how to run it, how the code is laid out and what the tests cover.

## Before you start

- Comment on the issue before you start, so that nobody does the same work twice. Issues labelled `good first issue` are a good place to begin.
- An issue is closed when its fix is merged into `develop`. The label `in next release` means that the fix is not on the site yet.
- For a new feature or a larger change, open an issue first and wait for a reply. A small fix can go straight to a pull request.
- For a bug, give the shortest program that shows it, what you expected and what happened. If MARS 4.5 does something else, say what it does.

## Branches and pull requests

1. Fork the repository and branch off **`develop`**, not `main`. `main` only receives releases.
2. Name the branch after the kind of change, the issue and the topic: `fix/284-globl-names`, `feat/272-cycle-slider`, `docs/contributing`.
3. Open the pull request against **`develop`**. GitHub suggests `main`, so change it.
4. Keep to one topic per pull request, and write `Closes #N` in the description.
5. Change only what the issue needs. Leave out rewording, reformatting and clean-ups of code that you only pass by: they hide the change itself. If something else needs work, open an issue for it.
6. In the description, say what changes and why, and which checks you ran. Say also what you did not run.
7. Leave "Allow edits by maintainers" ticked, so that small things can be fixed without another round.

The checks of a first contribution start after a maintainer has approved them. Pull requests are merged with a merge commit, so your commits stay in the history as you wrote them.

- Until five of your pull requests are merged, you can have one open at a time. Drafts do not count.
- A pull request that waits 14 days for your reply is closed. Comment on it when you want to go on, and it is opened again.
- A check may add the label `closer look`, with the reasons in its summary. It is a hint for the review and not a verdict. To see what it finds, run `python tools/check_pull_request.py upstream/develop HEAD`, where `upstream` is this repository.

## Commits

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
fix(asm): recognize whitespace-separated names in .globl

- `.globl x main` declared one symbol named `x main`, so the program did not start at `main`.
- Other directives keep their operand parsing.
```

- The subject is `type(scope): subject`. Types: `feat`, `fix`, `test`, `docs`, `build`, `style`, `refactor`, `chore`. Scopes: `asm`, `disasm`, `sim`, `timing`, `cp0`, `api`, `core`, `backend`, `frontend`. The scope may be left out.
- Add a body only if it says something that the subject does not. Write it as a list, one line for each point, without wrapping the lines.
- Say what changed and why. Which tests you ran belongs in the pull request.
- Keep commits small. Each one should make sense and pass the tests on its own.

## Code and tests

- A bug fix comes with a test that fails without it. A few tests that each check something different are better than many that check the same.
- Run the quick checks before you push: the backend tests for Python; `npx tsc --noEmit`, `npm run lint` and `npm test` for the frontend. The [README](README.md#testing) lists every check. CI runs them all, so you need not run the slow browser tests yourself.
- MARS 4.5 is the reference for syntax, syscalls and pseudo-instructions. The README lists the [differences](README.md#differences-from-mars) that are on purpose.
- Do not edit generated files. Instructions, registers and syscalls are described in `isa/mips32/*.toml`; run `python tools/gen_isa.py` after a change and commit what it writes.
- If a change is meant to alter what programs do, run `python tools/traces.py update` and commit the new traces with it.
- For anything visible, follow [DESIGN.md](DESIGN.md).

## AI tools

You may use them. Say so in the pull request, not in the commit messages. Read and test what they produce before you send it: you answer for it as for your own work. A pull request is judged by its change, however it was made.

## Licence

By contributing you agree that your work is published under the project's licences: [MIT](LICENSE) for the code, and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for the learning content on the Learn page and the challenges. Send only work that you have the right to give.
