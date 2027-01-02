# BOCAdeLobo

A judge system for ICPC-style programming contests. It does what BOCA (the
judge used in Brazilian contests) does, with a modern real-time interface and
with balloon delivery built into the support staff's workflow.

![Live scoreboard of a sample contest](docs/imagens/placar.png)

Written in TypeScript: Next.js for the interface, Fastify for the API, and
PostgreSQL as database, judging queue and event channel. Each submission runs in
its own container, with no network and with time and memory limits. The reasoning
behind each choice is in [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

The interface is in Brazilian Portuguese, so the screen names below are quoted as
they appear in the app.

<details>
<summary>More screens: judging and balloons</summary>

![Judging queue with the team's code and the suggested verdict](docs/imagens/julgamento.png)

![Balloon panel for the support staff](docs/imagens/baloes.png)

</details>

## What it does

**For teams**

- Submit a solution with a confirmation step (the wrong file costs 20 penalty minutes)
- Language detected automatically from the file extension
- Submission history with verdict, run time and the judge's note
- Private conversation with the organizers to clarify problem statements
- Print queue
- The balloons they have won, in each problem's color
- A timer that follows the **server's** clock, not the team machine's

**For judges**

- Judging queue with the source code side by side
- Verdict suggested by the autojudge, confirmed with one click or `Enter`
- Every BOCA verdict, plus memory and output limit exceeded
- Conversations with teams, with a sound alert for new questions
- Messages started by the organizers, to one team or to all of them
- Publish a conversation as a general notice when the question matters to everyone
- Bulk rejudging (for a test case fixed in the middle of the contest)
- Audit trail of every decision

**For the support staff**

- Balloon panel in three columns: to deliver → on the way → delivered
- Sound alert for each new balloon (the staff is often in another room)
- Room and seat of each team, problem color and first-to-solve highlight
- Warning for balloons that have been waiting too long
- Print queue with the file ready to open

**For the organizers**

- Contests, problems, test cases, PDF statements, teams and languages
- **Pause and resume the contest** (fire alarm, power outage): the timer stops for
  everyone and the time lost is added back at the end
- **End early** and reopen, without touching the duration or the scoreboard
- See and reset any team's password, one by one or all at once
- Enroll teams by selection (one, several or all), and the selection survives
  page changes
- Edit an existing problem (time limit, memory, color, comparison) and team data
  (name, institution, room, seat, unofficial team)
- Delete a whole contest, confirmed by typing its name, with file cleanup
- Scoreboard freeze and a big-screen mode with automatic scrolling
- Autojudge monitoring: judging, disabled, shut down or crashed, with fixed slots
  so that restarts do not fill the panel with dead entries
- Notification center: history in order of arrival, sound, and operating system
  notifications even with the tab in the background
- Full backup, and results exported as JSON and CSV
- Dress rehearsal script to run the day before

## Languages

The five used in the Brazilian ICPC contest: **C, C++, Java, Python 3 and
Kotlin**. The language table can be edited from the panel: add one, adjust the
compiler flags or disable it without touching the code.

## Running it for the first time

**Requirements:** a **Linux** machine with Docker and Docker Compose v2
(`docker compose version` must answer), internet access during the build and
**about 6 GB of free disk** (the compiler image alone takes about 1.5 GB). Use a
user that can talk to Docker (in the `docker` group, or use `sudo` in every
command).

> **Why Linux:** the autojudge creates containers through the host's daemon and
> mounts the working directory at the same path on both sides. On Docker Desktop
> (macOS/Windows) that path is not the same, and judging fails.

### Step 1: Get the code

```bash
git clone https://github.com/ShybaPsY/BOCAdeLobo.git
cd BOCAdeLobo
```

### Step 2: Create the `.env` file with the secrets

```bash
cp .env.example .env
```

Open `.env` and fill in the **four** empty values (the system refuses to start
without them). Generate the first three with `openssl rand -hex 32`:

| Variable | What it is for |
| --- | --- |
| `POSTGRES_PASSWORD` | database password |
| `SESSION_SECRET` | signs the session cookie (at least 32 characters) |
| `JUDGE_TOKEN` | secret shared by the API and the autojudges |
| `ADMIN_PASSWORD` | password of the administrator created in step 5 |

Two others you may need to adjust:

- **`PUBLIC_PORT`**: the default is `80`. If port 80 is already taken, `up` fails
  with *port is already allocated*; set it to `8080` and the system answers at
  `http://localhost:8080`.
- **`PUBLIC_URL`**: the address teams will use. For a demo on a single machine,
  keep `http://localhost`.

### Step 3: Build the compiler image

```bash
docker compose --profile build-only build sandbox
```

**Do not skip this step.** This is the image where submissions actually run (C,
C++, Java, Python and Kotlin). It lives in a separate profile because it is not a
service, and **`docker compose build` alone does not build it**. Without it the
whole system starts and only fails when it has to judge the first submission.

It is about 1.5 GB and takes 5 to 15 minutes the first time, depending on the
network. Kotlin is downloaded from GitHub; if your network blocks it, everything
else works and you can disable Kotlin in the panel later.

### Step 4: Build and start the system

```bash
docker compose build
docker compose up -d
```

Wait until everything is up:

```bash
docker compose ps
```

You should see `db`, `api`, `web`, `proxy` and **two** `judge` (the default of
`JUDGE_REPLICAS`). `api` takes up to about 40 s to become `healthy`, because it
applies the database migrations before starting.

### Step 5: Create the languages and the administrator

```bash
docker compose exec api node_modules/.bin/tsx prisma/seed.ts
```

This creates the five languages, the administrator (with the password from
`ADMIN_PASSWORD`) and a **disabled** practice contest, ready to be edited. It is
safe to run again: nothing is duplicated.

### Step 6: Check that everything is up

```bash
curl http://localhost/health          # must answer: ok
docker compose logs --tail=20 judge   # must show "Registrado na API" (registered)
```

Open `http://localhost` in the browser and you get the sign-in page. Sign in with
`admin` and the password from `ADMIN_PASSWORD`. **Change the password on the first
access**; the system keeps reminding you until you do.

Under **Direção → Autojudges** you should see `autojudge-01` and `autojudge-02` in
green, with the compiler versions. If it says *"Imagem de sandbox não encontrada"*
(sandbox image not found), step 3 was skipped.

### Step 7: Prove that it really judges

This is the test that matters. It drives the whole system through the API: creates
a contest, problems with test cases and teams, submits solutions that must get
each verdict (accepted, wrong answer, time limit exceeded, compilation error),
waits for the autojudge, and checks the scoreboard and the balloon queue.

```bash
ADMIN_PASS="the-password-from-your-.env" node scripts/ensaio.mjs
```

It needs Node 18 or newer on the machine (`node --version`). If you changed the
port: `BASE=http://localhost:8080 ADMIN_PASS=... node scripts/ensaio.mjs`.

If it ends with no failures, the whole chain works: API, queue, autojudge,
compilers, verdicts, scoreboard, balloons and backup.

At the end it **disables** the rehearsal contest and keeps the data, so you can
check the result in the panel and delete it whenever you want. With `MANTER=1` the
contest stays **active**, which is how to demo the system with real data on
screen:

```bash
MANTER=1 ADMIN_PASS="..." node scripts/ensaio.mjs
```

Then open the scoreboard and the balloon panel: the rehearsal submissions are
already there, judged.

### If something goes wrong

| Symptom | Likely cause |
| --- | --- |
| `port is already allocated` | port 80 is taken: use `PUBLIC_PORT=8080` in `.env` |
| `required variable SESSION_SECRET is missing` | the secrets in `.env` were not filled in (step 2) |
| The panel says "Imagem de sandbox não encontrada" | step 3 was skipped |
| Autojudges in red, everything else up | `docker compose logs judge`: almost always access to `/var/run/docker.sock` |
| `permission denied` from Docker | your user is not in the `docker` group; use `sudo` |
| A submission stays in the queue forever | no autojudge is enabled: see **Direção → Autojudges** |

To start over (**this deletes the database and the files**):

```bash
docker compose down -v
```

### Everyday commands

```bash
docker compose logs -f api          # follow the API
docker compose restart judge        # restart the autojudges
docker compose up -d --scale judge=4  # more autojudges, with the system running
docker compose down                 # stop everything, keeping the data
```

### Rehearsal the day before

The rehearsal from step 7 is also what you run the day before the contest, on the
real hardware and network, pointing at the room's server:

```bash
BASE=http://192.168.1.10 ADMIN_USER=admin ADMIN_PASS=... node scripts/ensaio.mjs
```

It creates its own rehearsal contest and disables it at the end. It does not touch
the real contest, but it does **activate** the rehearsal one while running, so do
not run it during the contest.

## Documentation

| Document | What it is for |
| --- | --- |
| [docs/ARQUITETURA.md](docs/ARQUITETURA.md) | How the system is built and why each decision was made |
| [docs/COMO-FUNCIONA-UM-JUIZ.md](docs/COMO-FUNCIONA-UM-JUIZ.md) | What a contest judge does and why, for first-time operators (in Portuguese) |
| [docs/OPERACAO.md](docs/OPERACAO.md) | Contest day runbook, with what to do when something goes wrong (in Portuguese) |

## Development

```bash
pnpm install
pnpm --filter @bocadelobo/shared build

# Development database
docker run -d --name bdl-pg -p 5432:5432 \
  -e POSTGRES_PASSWORD=dev -e POSTGRES_USER=dev -e POSTGRES_DB=bocadelobo \
  postgres:16-alpine

cd apps/api
export DATABASE_URL="postgresql://dev:dev@localhost:5432/bocadelobo?schema=public"
export SESSION_SECRET="anything-with-32-characters-or-more"
export JUDGE_TOKEN="development-token"
pnpm db:migrate && pnpm db:seed && pnpm dev

# In another terminal
cd apps/web && pnpm dev
```

### Tests

```bash
pnpm test        # every package
pnpm typecheck   # type checking
```

The API tests need a reachable PostgreSQL; point `TEST_DATABASE_URL` at it. The
autojudge tests compile and run real C programs, with `boxrun` compiled on the
spot.

## Structure

```
packages/shared     Pure rules: ICPC scoring, verdicts, output comparison
apps/api            Fastify API: authentication, submissions, judging, scoreboard
apps/judge          Autojudge: claims work from the queue and runs it in the sandbox
apps/web            Next.js interface
docker/sandbox      Image with the compilers and the boxrun executor
scripts/ensaio.mjs  Dress rehearsal / smoke test
```

## License

[MIT](LICENSE). Independent project, not affiliated with the official BOCA.
