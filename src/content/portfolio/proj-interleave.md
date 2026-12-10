---
title: Interleave
section: projects
overview: AI QA Engineer for end to end verification
banner: "/imgs/interleave-banner-img.png"
order: 7
links:
  - label: App
    href: https://interleaveqa.com/
  - label: Docs
    href: https://docs.interleaveqa.com/
metadata:
  - label: Tech Used
    value:
      - Bun, Hono, hosted on Fly.io
      - NextJS, hosted on Vercel
      - mise, process-compose, Railpack
      - Turborepo, Biome
      - R2 Object Storage
      - Inngest
      - PostgreSQL
      - AI SDK, Jev, Anthropic API
      - E2B
      - Stripe
      - Sentry
    icon: Shapes
  - label: Date
    value: Nov 2026 - Dec 2026
    icon: CalendarRange
  - label: Duration
    value: 1 month
    icon: CalendarRange
  - label: Team
    value: Solo Project
    icon: User
  - label: Links
    value:
      - text: App
        url: https://interleaveqa.com/
      - text: Docs
        url: https://docs.interleaveqa.com/
    icon: Link2
---
# Overview

Interleave is an end to end agentic QA system that builds your app in a cloud sandbox, determines test cases for it based on a PR, and runs through them, returning hard evidence like videos and logs. It doesn't just see the UI, (which most AI QA tools are limited to), it has full observability over your full stack, database included. This allows it to make complete judgements and catch more than simple UI issues. 

![Interleave launch video](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave-launch-40s-electric-dreams.mp4 "https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave-launch-poster.jpg")

There were many conversations I had with devs, engineering managers, mentors, and other founders that led this product to where it is today. I was fortunate enough to end up pitching it at TechTO's 2026 Canadian Rocketship event during the community open mic to hundreds of people in Toronto's tech startup ecosystem.

![Pitching Interleave at TechTO](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/techto.jpg)

# How Interleave Works

The core flow is driven by direct interaction from the user's coding agent or github PR. They can comment `@interleave test` on a pull request. Interleave boots the app in an isolated cloud sandbox, works out which user flows the change can break, and drives a real browser through each one. It responds on GitHub with a PR comment, an optional GitHub Actions check, and a dashboard report with a video of every case + detailed interaction events and logs for full observability.

![Run review summary](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/run-summary.png)
![A failed case](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/case-failed.png)

# How an app is built

A major benefit of using Interleave is that it rebuilds your app in a cloud sandbox, agnostic of your services, framework, language, stack, and specific configuration details. I wanted to have the UX be somewhat similar to Vercel's, with one click deploy for a project, with all the framework level piping abstracted away. 

Interleave comes with a CLI:
```bash
npm install -g @interleaveqa/cli
interleave login
interleave init
``` 

The CLI was built using <a href="https://github.com/tj/commander.js" target="_blank" rel="noopener noreferrer">commander.js</a>, a NodeJS CLI building tool.

`init`: A deterministic static scan of the repo which outputs an `interleave.yml` recipe that can be used to rebuild the app
1. scans your repo and machine: lockfiles, toolchain files, .env* keys, running processes and containers, local database row counts. Env values are fingerprinted and values are never sent.
2. Drafts a recipe: runtimes, services, setup steps, the app's start command and health check. It shows a summary for you to confirm.
3. Classifies env vars. Local services become sandbox sidecars, test keys are encrypted and uploaded, live keys are blocked, and production telemetry is turned off. 
4. Encrypts secrets on your machine to the project's public key and uploads the sealed box.
5. Builds the environment in the cloud and streams each step:
```bash
Building in the cloud (setup 1a2b3c4d)…
  00:12 runtimes (node 22.11)      ✓
  00:41 install                    ✓
  00:48 postgres 16 · redis 7      ✓
  01:05 setup (2 steps)            ✓
  01:20 GET http://localhost:3000/api/health → healthy ✓
  01:38 snapshot                   ✓
✓ Environment ready · snapshot saved
```

Note that a github app must be installed on the repo for this to proceed. After the user commits `interleave.yml` they are all set to run interleave on their PRs.

## The recipe

A sample `interleave.yml` recipe for a NextJS app with Postgres and Redis:
```yml
version: 1
runtimes:
  node: "20"
  pnpm: 10.34.7
services:
  postgres:
    version: "16"
    port: 5432
    db: acme
    user: acme
    password: acme
  redis:
    version: "7"
    port: 6379
apps:
  web:
    install: pnpm install --frozen-lockfile
    build: null
    start: pnpm run dev
    port: 3000
    role: ui
    health:
      path: /api/health
      timeout: 180s
setup:
  - pnpm exec prisma migrate deploy
  - run: pnpm run db:seed
    soft: true
env:
  DATABASE_URL: postgresql://acme:acme@localhost:5432/acme?schema=public
  REDIS_URL: redis://localhost:6379
  NEXTAUTH_URL: http://localhost:3000
  NEXTAUTH_SECRET: secret://generated/NEXTAUTH_SECRET
auth:
  strategy: credentials
  username: ada@acme.test
  password: secret://TEST_USER_PASSWORD
triggers:
  pull_request:
    enabled: true
    branches: [main]
```
A full CLI reference can be found <a href="https://docs.interleaveqa.com/interleave-yml#sandbox" target="_blank" rel="noopener noreferrer">here</a>. 

## Inter-case data reset

When interleave runs cases on the build, sometimes past case's data can interfere with the current case. For example if a pervious case added an item to cart and the new case creates another item and updates it, it may expect only *one* item to be in the cart. For cleanliness, I added a DB data reset in between cases, configurable in `interleave.yml`
```yml
database:
  command:
    run: npm run db:reset
```

# Running Cases

With setup out of the way, the next challenge was the end-to-end testing engine and surrounding orchestration logic and evidence persistance. I benchmarked a few cloud sandbox providers and ended up going with E2B. Interleave users have the sandbox options of `small` which is 2 vCPU / 4 GiB or `large` which is 4 vCPU / 8 GiB and costs about twice as much per sandbox-minute.

```yml
sandbox:
  size: large
```

When a run is triggered from a PR, an event is sent to Inngest which handles durable workflows and retries. A sandbox is spun up, the app is built, and a run begins.

Every run goes through the same pipeline, coordinated on Inngest so if something crashes halfway through, the run can safely pick up where it stopped earlier instead of starting over.

![Run pipeline diagram](/imgs/interleave/interleave-run-pipeline.png)

## Case orchestration

The orchestrator (Claude Sonnet) is the agent that decides *what* to test. It gets one structured output call with four layers of context: rules, the project, the pull request, and the question.

![Case orchestration diagram](/imgs/interleave/interleave-orchestrator.png)

The model returns two lists: library cases worth re-running, and new cases for behaviour the library doesn't cover yet. A new case is a full test file. Here's a real one it generated for an account settings change:

```ts
import { expect, secrets, test } from "e2e";
test("Reject account settings save when name is too short", { tags: ["account", "auth"] }, async ({ app, agent, screen }) => {
  await app.open("/login?callbackUrl=%2Faccount");
  const login = screen.getByTestId("login-form");
  await login.getByLabel("Email").fill("ada@acme.test");
  await login.getByLabel("Password").fill(secrets.get("LOGIN_PASSWORD"));
  await login.getByRole("button", { name: "Sign in" }).click();
  await agent.assert("The account settings page is displayed");
  await agent.act("Set the name field to the given value and submit the settings form", { params: { name: "A" } });
  await expect(screen.getByText("Name must be at least 2 characters.")).toBeVisible();
});
```

Cases mix two kinds of steps. Normal Playwright-style code (`getByLabel`, `click`, `expect`) for things that are known and stable, and natural language `agent.act` / `agent.assert` steps for things that need to adapt to the page. The final assertion is always deterministic, so a case can't pass just because a model *felt* like it worked.

![Cases planned for a run](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/run-cases.png)

## The engine

For actually driving the browser I built on top of an open source e2e testing framework, behind my own `InterleaveEngine` interface so I can swap it out later if needed. Instead of a big LLM looking at screenshots, each `agent.act` step is handled by a **decision model** (Jev). It reads the page as a list of controls from the accessibility tree and picks an operation and a target, along with a probability for each choice. It's very cheap and fast: in my first eval batch the decision model cost about $0.0025 per run, compared to about $0.03 for the orchestrator.

## Evidence

Every attempt records:
- A video of the browser, with a pulse on every click
- A step timeline
- Browser console logs
- Network requests (HAR)
- Backend logs from the app's own processes
- A **database diff**

The database diff was one of my favourite features to build. After the app boots, Interleave installs audit triggers on every user table in Postgres. Each case then gets a `db_diff.json` of the inserts, updates and deletes that happened during it. So if a "Save" button shows a success toast but nothing was written to the database, Interleave can actually tell.

![Database diff on a case page](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/case-database.png)

## The judge agent

A failed case doesn't mean the PR is broken. The test could have made a bad guess, the agent could have gotten stuck, or the change could be intended. The judge's job is to decide which one, and it picks from five verdicts:

- `regression`: the PR broke something
- `intended_change`: the behaviour changed on purpose
- `test_defect`: the test made a wrong assumption
- `agent_limitation`: the agent couldn't do the step
- `environment`: the sandbox or a service had a problem

Only `regression` counts against the PR.

The first pass runs on Claude Haiku since it's cheap. If the verdict is risky, it gets escalated to Sonnet for a second opinion. Risky means things like low confidence, a `regression` on a huge diff, or an `intended_change` (which would clear a red case). Sonnet's verdict is the one that stands.

![Judge agent diagram](/imgs/interleave/interleave-judge.png)

The judge also does a few other jobs:
- **Reviews passing cases**: a generated test can pass on an assertion that doesn't actually prove its claim. The judge compares two screenshots (before the last action and at the end) against the case's title. This one caused a lot of problems at first, more on that in the evals section.
- **Rewrites broken cases**: a `test_defect` or `agent_limitation` case can be rewritten once by the orchestrator.

![Judge notes on a failed case](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/case-details.png)

# Evals

Building an AI QA tool that's wrong is worse than not having one. False positives like a red X on a clean PR teaches people to ignore it, and a green check on a buggy PR is just as bad. So I built an eval suite to measure two things:
- **False failures**: how often Interleave goes red on a clean PR
- **False successes**: how often it goes green on a PR with a real bug

I made a corpus of **44 PRs** across 4 fixture apps, each on a different stack: Next.js, Vite + Express + Postgres, FastAPI + React, and Django + htmx. 24 PRs have a seeded bug and 20 are clean. Bugs fall into categories like wrong data, filter or sort ignored, save not persisted, wrong permissions, broken validation, 500 errors and false success messages. Clean PRs are pure refactors, new features or intended changes.

To make sure the labels themselves were right, every PR has a hand written Playwright test that runs with no model. A bug PR must fail it on its branch and pass it on main. A clean PR must pass. All 44 labels were verified this way for $0.12.

I also kept a **held-out split** (all of the Django app, plus one bug and one clean PR from each other app) that I never tuned against. Otherwise I'd just be overfitting my prompts to the corpus.

Each PR runs 3 times since generated tests differ between runs, so one full eval is 132 runs. Runs are scored as:
- **Red**: a case failed with a `regression` verdict
- **Uncertain**: nothing red, but something was blocked or in doubt, so a person should look
- **Inconclusive**: crashed or tested nothing
- **Caught for the right reason**: red on a bug PR, *and* the failure reason actually matches the seeded bug's symptom

That last one matters. Going red on a bug PR because of some unrelated flaky step isn't really a catch.

![Eval harness diagram](/imgs/interleave/interleave-evals.png)

## First results

The first full run cost **$5.74 for 132 runs**, about $0.04 per run, with a median run time of 152 seconds. Accuracy wasn't good enough:

| | Result | Target |
|---|---|---|
| False failures (clean PRs) | 17.5% | 0% |
| Caught for the right reason (bug PRs) | 82.5% | 90%+ |
| False successes (bug PRs) | 15.8% | |

Reading through every failure by hand turned up a few clear problems:
1. **The passing-case review caused as many problems as it solved.** It contradicted 7 passing cases, and 4 of those were on clean PRs. For example, a test sorted a list and then restored the original order. The review treated the sorted screen as "the original" and failed a correct restore.
2. **The judge blamed the PR for test mistakes.** Generated tests would hard code wrong guesses about seed data (expecting "Buy groceries" to already be done), and the judge called it a regression.
3. **Retries ran on dirty data.** Attempts shared the database, so a retry saw what the last attempt changed. In one run, a delete had already committed on attempt 1, so attempt 2 couldn't find the task and the judge called it an environment problem, hiding a real 500.
4. **Native dialogs blocked the agent.** Any app using `confirm()` or htmx's `hx-confirm` stopped the agent completely.

I found that where tests actually reached the bug, they were solid. Wrong data and ignored filters were caught in 24 of 24 runs.

However I also found a bug in my own scoring. The PR comment counted *every* failed case as red, whatever the judge said. So users were actually seeing a red on 31.7% of clean runs, not 17.5%.

# The repair agent

Going back to setup for a moment. `interleave init` drafts the recipe with a deterministic scan, but on repos it has never seen, that draft doesn't always boot. On a held-out set of 6 public repos, only 2 booted on the static draft alone. So for real users, the fallback is the normal path.

When the boot fails, a **repair agent** (Claude Sonnet) runs a tool loop in that same sandbox. It starts with the failed step and its logs, the current `interleave.yml`, the env var classifications from the CLI scan (never values), and a file listing of the repo.

Once the agent says it's fixed, the new recipe is booted again in a **fresh sandbox** to make sure it wasn't relying on leftover state. Only then is it saved as the project's next environment version.

![Repair agent diagram](/imgs/interleave/interleave-repair-agent.png)

I tested it on 5 deliberately broken recipes: a missing `DATABASE_URL`, the wrong Node version, missing migrations, a missing Redis service (where the cause only shows up in the health endpoint's response body), and all of those at once. It fixed all 5, each verified in a fresh sandbox, using at most 13 tool calls and $0.05 each. Most of the time is spent on restarts, since each one runs a full install and dev server compile.

# Fixes to improve accuracy

With the problems from the evals in hand, I worked through them one at a time and re-measured after each round.

**An "uncertain" outcome.** Before, every run was red or green. Now if something was blocked or the judge isn't sure, the PR comment says "❓ Needs a look" instead of guessing. The comment also counts by verdict now, not just by status. And if the judge can't be reached at all, it falls back to uncertain instead of regression, so an outage can never turn a PR red.

**Safer passing-case reviews.** A claim about returning to an earlier state is now "unverifiable" from two screenshots instead of failing. I also fixed a screenshot timing bug: 4 of the review's false failures said the two screenshots were "identical", because they were taken at the wrong time.

**Accept native dialogs by default.** A person would click OK, so every case now starts with a small prelude that accepts dialogs, unless the test registers its own handler. I first tried a planner rule for this, but it failed because `hx-confirm` usually sits in a template the diff doesn't touch.

**Reset the database between cases.** This fixed the dirty retry problem. For Postgres it's automatic, and for anything else you can set a `database.command` like I showed earlier.

![PR comment with Needs a look](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/pr-comment.png)

After the first round (measured on Gemini models for cost, on the tuning split):

| | Before | After |
|---|---|---|
| False failures (clean PRs) | 19.4% | **0%** |
| False successes (bug PRs) | 2.4% | **0%** |
| Caught for the right reason | 59.5% | 57.1% |

So Interleave stopped giving *wrong* answers, but it said "uncertain" too often. The biggest remaining gap was the judge dismissing real bugs as test mistakes. In a couple of cases the test found the bug and the judge said the test "assumes a static state", or that the app "deliberately truncates".

# Other features

**Case library.** Every case Interleave writes is saved to the project's case library. On the next PR, the orchestrator can pick library cases to re-run instead of writing new ones, and replayed steps are much cheaper since they skip the model. The library shows each case's status, last result and flaky history.

**Quarantine.** If a case is flaky in 3 of its last 10 results, it's automatically quarantined. Quarantined cases still run, but they're listed as "not counted" and never decide the PR's result. You can also quarantine or release cases by hand.

**Debug with agent.** Every failed case has a "Debug with agent" button that copies a prompt for Claude Code, Codex or Cursor. The prompt points the agent to the Interleave MCP server, which can pull up the case, its evidence and the run report, and trigger a new run once it's fixed.

![Case library](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/case-library.png)
![Debug with agent](https://pub-ad1cb6a441e9477cb84db5696dccda76.r2.dev/interleave/debug-with-agent.png)

# Limitations

Not everything worked out the way I wanted.

**The decision model trades accuracy for speed and cost.** Traditional LLM computer use takes a screenshot every step and burns through reasoning tokens, but it ends up catching smaller edge cases better. The decision model only sees the page as a list of controls from the DOM, so it misses anything that isn't on that list yet.

I ran into this testing Interleave on my Horus Scanner app. A PR added thread folders, and the "delete folder" case kept getting blocked. When I watched the video, the issue was clear: the folder's menu button only shows up when you hover over the folder row. Since the button wasn't in the DOM's list of controls, the decision model wanted to tap the menu (89% sure) but had no target to tap. A screenshot based agent would have seen the row and tried hovering it. I worked around it by teaching the case writer to call `.hover()` in code first, but that only works when the diff or component code shows the control is hover-revealed. The real fix would be recording hover-revealed controls during the crawl.

![Why the hover menu was missed](/imgs/interleave/interleave-hover-limitation.png)

**Complex, multi-service production systems are still unknown.** For hobbyist projects (one framework, a standard 3 tier architecture with a frontend, backend and database), this is proven. The product works as a sort of "Vercel for e2e verification": if your project already has a normal setup, it's very easy to get going. Horus Scanner was actually 3 separate repos (a Python MCP server, a Bun API and a Next.js frontend), and I had to merge them into a temporary monorepo just to test it. Bigger systems with many services, queues and third party dependencies haven't been tried, and I expect the recipe and repair agent would need a lot more work there.
