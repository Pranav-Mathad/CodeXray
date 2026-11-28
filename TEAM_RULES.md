# Team rules

Three rules everyone on the team follows, and every coding tool working for them. Where
they differ from `CONTRIBUTING.md`, this file wins.

## 1. Commit messages are one simple line

One short line that says what changed. No body, no bullet list, no trailers.

```
Add the snapshot file table
Fix path mapping for renamed files
```

## 2. No mention of AI usage anywhere

Nothing we write says a tool helped write it. That covers commit messages, pull request
titles and descriptions, code comments, docs and branch names.

- No `Co-Authored-By` lines for a tool.
- No "generated with" or "written by" lines.

This is about how we work. It does not change what the product reports: the "no AI
signal" wording in `spec.md` §12.4 stays as it is.

## 3. No new test cases: run it and check

Do not write test cases. After every critical point, run the real thing and look at what
comes out.

A critical point is any place where a mistake would spread: a stage writes its tables or
files, a contract or schema changes, a command is wired up, a screen loads a bundle.

- Run the actual command on real input, for example `uv run codexray <command>` on a
  repository, or open the screen in the browser.
- Check the result yourself: the rows, the JSON, the page. For a stage, run it twice and
  confirm the output is identical.
- Say in the pull request what you ran and what you saw.
- If it could not be run, say so. Do not report it as working.

The tests already in the repository stay, and `make check` must still pass before you
push. When your stage works, still delete its line from `STUBS` in `tests/test_cli.py`.
This replaces "add your own tests" in `CONTRIBUTING.md`.
