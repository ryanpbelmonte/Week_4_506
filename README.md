# Week 4 Individual Assignment: Systematic Debugging with AI — Node.js/Express Race Condition

> **Portfolio highlight** — UW Tacoma GCSDE individual assignment (TCSS 506). Diagnosed
> and fixed a save/publish race condition in a Node.js/Express app using a deterministic
> test harness, code instrumentation, and an AI-reviewed fix — delivered through
> PR-gated CI. See [PR #1](https://github.com/ryanpbelmonte/Week_4_506/pull/1) for the
> full commit-by-commit process.

## The bug

The app had a save/publish race condition: when a user edited a draft and clicked
Publish within ~200ms of a prior Save, the save for the newest content was still in
flight when publish read state — so publish served stale content instead of the latest
edit.

## What I did

- Built a deterministic HTTP test harness to reproduce the race under controlled
  timing, rather than relying on manual reproduction
- Instrumented the server to trace execution order and capture **5/5 reproducible
  stale-publish failures** in trace logs before writing any fix
- Resolved the shared-state concurrency bug by **serializing save and publish
  operations through a Promise queue**
- Validated the fix against the pre-written regression test (`tests/race.test.js`) —
  failing before the fix, passing after
- Got a fresh AI to review the fix and documented that exchange
  (`ai-conversation-fix.md`), then applied review feedback (renamed a counter, fixed
  comments, reset logic) and logged the review itself (`review.md`)
- Answered structured reflection questions on the debugging process and the AI
  collaboration (`reflection.md`)
- Shipped through GitHub Actions CI gating the PR

## Repo structure

```
app/
  server.js       The Express app — race condition and fix live here
  static/
    index.html    Frontend — textarea, Save button, Publish button

harness/          Deterministic test harness used to reproduce the race

tests/
  race.test.js    Pre-written regression test — passes after the fix

.github/
  workflows/
    test.yml      CI workflow — runs the regression test on every PR

ai-conversation-fix.md   AI-assisted fix discussion and verification
review.md                Fresh-AI code review of the fix
reflection.md             Reflection questions on the debugging process
```

## Try it

```
git clone https://github.com/ryanpbelmonte/Week_4_506.git
cd Week_4_506
npm install
npm start
```

Open `http://localhost:3000`, then see `npm test` for the regression check.

## Assignment context

Individual assignment, TCSS 506 (Practical Full Stack Development & Cloud), UW Tacoma
GCSDE — evidence-first debugging exercise: instrument, prove the bug, fix it, get a
fresh AI to review the fix, ship it through PR-gated CI.
