# Setup

## 1. An API key that cannot cost much

The demo is public, so the key gets its own workspace with its own spending limit. Do this before the key goes anywhere.

1. [Create a workspace](https://platform.claude.com/settings/workspaces) in the Claude Console, for example `browser-agent`. Don't use the default workspace.
2. Give it a small monthly limit under [Spend limits](https://platform.claude.com/spending/spend-limits), for example $5.
3. Create an API key in this workspace.

This limit is the real guarantee. The limits below live in the server's memory, and a restart sets them back.

## 2. Run it on your computer

You need Node.js 24 or newer.

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

Put the key after `ANTHROPIC_API_KEY=` in `.env`. Git ignores this file.

```bash
npm run goal -- "Which year was the Eiffel Tower finished?"
npm run dev
```

The first command works on one goal in the terminal. The second one starts the server on http://localhost:3000.

## 3. Limits

| Variable | Default | What it limits |
|---|---|---|
| `MAX_STEPS` | 20 | Answers of Claude in one run |
| `MAX_RUN_SECONDS` | 180 | Time of one run |
| `MAX_RUN_DOLLARS` | 0.10 | Cost of one run, checked before each call to Claude |
| `RUNS_PER_DAY` | 4 | Runs of one visitor in a day (UTC) |
| `DOLLARS_PER_DAY` | 0.50 | Cost of all runs in a day (UTC) |

Only one run goes on at a time. A run sets its full `MAX_RUN_DOLLARS` aside when it starts, and its real cost is counted when it ends.

## 4. Put it on Render

1. Set the spending limit from step 1 first.
2. In Render, create a Blueprint from this repository. It reads `render.yaml`: free plan, Docker, health check.
3. Render asks for `ANTHROPIC_API_KEY`. Paste the key there, never into a file in the repository.

The free server sleeps after some time without visitors and needs about a minute to wake up.
