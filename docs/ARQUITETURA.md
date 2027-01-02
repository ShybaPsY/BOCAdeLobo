# Architecture

## Overview

```
                        ┌──────────────┐
   teams, judges,       │    nginx     │   port 80, single entry point
   support staff ──────▶│              │
                        └──────┬───────┘
                        ┌──────┴───────┐
                        │              │
                  ┌─────▼─────┐  ┌─────▼──────┐
                  │  Next.js  │  │  Fastify   │
                  │ interface │  │    API     │
                  └───────────┘  └─────┬──────┘
                                       │
                              ┌────────▼────────┐
                              │   PostgreSQL    │
                              │  data + queue + │
                              │  LISTEN/NOTIFY  │
                              └────────┬────────┘
                                       │ HTTP (token)
                              ┌────────▼────────┐
                              │   autojudges    │
                              │  (N replicas)   │
                              └────────┬────────┘
                                       │ docker run
                              ┌────────▼────────┐
                              │ isolated sandbox│  1 container per submission
                              │  (boxrun + gcc, │  no network, cgroups, rlimits
                              │  g++, JVM, py)  │
                              └─────────────────┘
```

## Decisions and the reasons behind them

### PostgreSQL only, no Redis

The judging queue is a table read with `FOR UPDATE SKIP LOCKED`; real-time events
use `LISTEN/NOTIFY`. Neither needs an external broker.

**Why:** every extra service is one more thing that can fail on contest day, and a
contest queue holds a few thousand items at most, well within what Postgres
handles without effort. Fewer parts, fewer reasons for someone to be debugging at
two in the morning.

### Autojudges talk to the API over HTTP, not to the database

The autojudge asks for work, downloads the files and returns the result, all over
HTTP authenticated with a shared token.

**Why:** autojudges can run on other machines in the room without exposing
PostgreSQL on the network, and the business logic stays in one place. It is the
same design DOMjudge uses.

### One container per submission, one `docker exec` per test case

Starting a container takes 200 to 500 ms. A problem with 40 test cases would spend
20 seconds on overhead alone. With one container per submission and one
`docker exec` per case (a few milliseconds), judging can stop at the first failing
case, as ICPC rules require, without paying that price.

### Two layers of isolation

| Layer | Responsibility |
| --- | --- |
| Container | No network, no capabilities, `no-new-privileges`, read-only root, no swap, memory limit, `--pids-limit`, unprivileged user |
| `boxrun` | Per-run limits (CPU, wall clock, address space, output size, processes), time and peak memory measurement, process group sweep at the end |

Both are needed. A fork bomb test during development showed that `RLIMIT_NPROC` is
not enough: it counts processes **per user**, not per run, and orphans outlive the
direct process. What contains that case is the container's `--pids-limit`; the
`boxrun` sweep makes sure the next test case starts clean.

### Opaque sessions instead of JWT

The cookie carries 32 random bytes; the database stores the hash.

**Why:** a session can be revoked immediately, for a team that left it open, a
changed password or a disabled user. A valid JWT would keep working until it
expired.

### Passwords with `scrypt` from Node's standard library

No `argon2` and no `bcrypt`.

**Why:** both require native compilation or a prebuilt binary. The system has to
install without surprises on a college machine, possibly offline. `scrypt` ships
with Node, is memory-hard, and is enough for the size of the problem (a few
hundred sign-ins).

### CPU time decides the limit; the wall clock is a safety net

The main limit is CPU time, which does not suffer from machine load. There is also
a looser wall clock limit, to catch programs that sleep or wait for input that
never comes.

Each submission gets one fixed core (`--cpus=1`) so that times are reproducible
across teams.

### Memory: cgroup, `RLIMIT_AS` and peak RSS

Compiled languages get `RLIMIT_AS` at the problem's limit. The JVM does not: it
reserves far more virtual memory than its actual heap, and `RLIMIT_AS` would kill
it at startup. For Java and Kotlin, control comes from `-Xmx` plus the cgroup
limit, and the memory verdict is decided by comparing the **peak RSS** with the
problem's limit plus the slack configured for each language.

### The freeze is applied on the server

The frozen scoreboard is not even computed with the new data. A team cannot find
the real standings by inspecting the browser's requests.

### The WebSocket carries notifications, not data

The socket says "something changed"; the client fetches through the REST API.

**Why:** authorization lives in one place. If data came through the socket, there
would be a second path for a frozen verdict to leak. If the socket drops, the
screens fall back to polling and never get stuck.

### A conversation always belongs to the team, not to whoever wrote first

The organizers can start a conversation with a team. Even then, `authorId` points
to the **team**, not to the professor: the team is the one that has to see the
conversation in its own inbox and be able to answer. Who started it is recorded in
`openedByStaff`, and the first message carries `fromStaff: true`, so the
transcript stays honest.

### Questions are conversations, and permission to answer comes from the API

A question about a problem statement is rarely settled in a single exchange, so a
conversation goes back and forth instead of being one question and one answer. Who
can write in each conversation is decided **in the API** (the `canReply` field),
not on the screen: a team that opens a general notice does not own that
conversation and cannot reply to it. Showing the text box and returning 403 on
submit would be worse than not showing it.

### The interface is a stadium scoreboard, not an admin panel

Warm neutrals (charcoal and bone paper) instead of dashboard blue-gray, condensed
type for numbers and headings, square corners, and a hierarchy made of rules and
blocks instead of rounded cards with shadows.

The rule behind everything else: **saturated color belongs to the data**. Green is
a correct answer, gold is first to solve, red is an error, amber is pending. The
primary button is solid ink, not a colored pill, so the only loud thing on screen
is the information that decides the contest.

Two themes: *arquibancada* (stands: dark, the default) and *papel* (paper: light),
because an auditorium with a weak projector or a lot of daylight swallows the dark
theme, and the scoreboard has to be readable from the back of the room. The choice
is stored in the operator's browser, since each screen in the contest may need a
different one.

The three fonts (Barlow, Barlow Condensed, JetBrains Mono) are **bundled with the
project**, not loaded from a CDN, for the usual reason: the contest server may be
offline.

### The timer follows the server's clock

The `/auth/me` response carries the server time; the client stores the difference
from its own clock and applies it every second. A room machine may have the wrong
time; there is only one official time.

## Code structure

```
packages/shared/          Pure rules, no I/O: the most tested part
  scoreboard.ts             ICPC scoring, tie-breaking, freeze
  checker.ts                Output comparison (exact, tokens, floating point)
  contest-time.ts           Contest phases and time conversion
  languages.ts              Default languages and main class detection
  verdicts.ts / roles.ts    Verdicts and roles

apps/api/
  prisma/schema.prisma      Data model
  src/routes/               Routes by area
  src/services/             Business rules and event bus
  src/lib/                  Storage, passwords, auditing, errors

apps/judge/
  src/judge.ts              Judging orchestration
  src/sandbox.ts            Translates the result into a verdict (pure, tested)
  src/docker.ts             Thin layer over the Docker CLI
  src/shell.ts              Command splitting without a shell (no injection)

apps/web/                   Next.js, screens by role
docker/sandbox/boxrun.c     Executor with limits
```

## What is tested, and why

| Area | Type | What it covers |
| --- | --- | --- |
| Scoring | Unit | Penalty, tie-breaking, freeze, first to solve, ties |
| Output comparison | Unit | Spaces, CRLF, tokens, numeric tolerance, presentation error |
| Verdict translation | Unit | Each `boxrun` state becomes the right verdict |
| Contest flow | Integration (real Postgres) | Submission, autojudge, judging, scoreboard, balloons, permissions |
| Questions | Integration (real Postgres) | Privacy between teams, two-way conversation, targeted message, publishing as a notice |
| Judging | Integration (real compilation) | AC, WA, TLE, MLE, output limit, compilation and runtime errors |
| Backup | Integration (real `pg_dump`) | The package is usable and contains the dump |
| Postgres URL | Unit | Translating the Prisma URL for `pg_dump` |

One question decided what to test: **what would break a contest without anyone
noticing in time**. Scoring fails silently; output comparison rejects a correct
team; a backup is only used when it is already too late.

## Where the bugs were found

Three real problems showed up during development and became regression tests:

1. **Nondeterministic verdict at the time limit.** The kernel's `RLIMIT_CPU` works
   in whole seconds, so with a 1000 ms limit `SIGXCPU` arrived with the measured
   time exactly equal to the limit, and the "greater than the limit" comparison
   was false. The same program got sometimes time limit exceeded, sometimes
   runtime error. Since contest limits are whole seconds, this would have hit the
   entire contest. Today `SIGXCPU` means time limit exceeded by definition.

2. **Broken backup.** Prisma's `DATABASE_URL` carries `?schema=public`, which
   `pg_dump` rejects. The backup would only have been used for the first time in
   the middle of a contest.

3. **Wrong penalty within the same second.** Two submissions in the same second
   were ordered by identifier, which is arbitrary: a correct answer could be
   counted after a wrong one sent later. Today the tie-breaker is the submission's
   sequential number.
