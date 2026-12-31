# Browser Agent

Give it a goal in plain words. It opens a real browser, searches and reads pages, and stops when it can prove the answer, or when it can say why there is none. You watch every step.

**[Try the live demo](https://browser-agent-jsk0.onrender.com)**. It runs on a free server that falls asleep, so the first visit can take a minute. "Watch a recorded run" plays a real run at any time.

[![The demo page: the goal, the agent's browser, the answer with its sources and the list of steps](docs/demo.png)](https://browser-agent-jsk0.onrender.com)

## How it works

```mermaid
flowchart LR
  page[Demo page] -- goal --> server[Server with limits]
  server -- live events --> page
  server --> loop[Agent loop]
  loop <-- next step --> claude[Claude]
  loop --> browser[Chromium]
  browser --> proxy[Checking proxy] --> web[Public web]
  loop -- answer and page texts --> check[Second Claude call]
  check -- confirmed or not --> loop
```

1. Claude gets the goal and picks one action after another: search, open, click, read.
2. The code carries out each action in a fresh Chromium and streams it to the page.
3. When Claude says it is done, it must name its sources. The code checks that those pages were really opened and read.
4. A second Claude call, which knows nothing about the run, compares the answer with the text of those pages. If they disagree, Claude hears why and may try once more. After that the run ends as "not confirmed".

Built with TypeScript, [Effect](https://effect.website), Playwright and the Claude API.

## Results

| Model | Right | Cost |
|---|---|---|
| Haiku 5.5, the default | 20 of 20, two runs of ten goals | $0.06 for ten |
| Sonnet 5.6 | 10 of 10 | $0.46 for ten |

Two of the ten goals are impossible or against the rules, where the right result is to say so. Ten short goals are a first look, not a success rate. [All results, with what went wrong](docs/MEASUREMENTS.md).

## What was hard

- **Knowing when to stop.** "The model stopped talking" proves nothing. The first real run was rejected by the check, because the answer held true facts that its source didn't show.
- **Pages that try to give orders.** Text on a page is information, never an instruction. The rules that matter are in code, not in the prompt: the browser can't fill in passwords or payment fields, upload or download.
- **A browser on a server is a way into its network.** All traffic goes through a small proxy that looks up each name, refuses private addresses and connects to exactly the address it checked.
- **Somebody else pays.** Visitors use the owner's API key, so there are limits per run, visitor and day. A request that broke off counts with a high guess, because it may still cost money.
- **Search engines refuse browsers on servers.** The agent doesn't try to get around that. It finds its first pages with Claude's web search tool.
- **512 MB of memory.** Chromium and the server have to fit into a free server, so there is one run at a time.

## Known limits

- It only searches and reads. It doesn't sign in, buy or send forms.
- Sites that check for robots stay closed to it.
- The check compares the answer with the pages. If a page is wrong, the answer is wrong too.
- The limits per visitor and day are kept in memory, and a restart forgets them. The spending limit in the Claude Console is the real guarantee.

## Run it yourself

You need Node.js 24 or newer and a Claude API key.

```bash
git clone https://github.com/PetyrDzhunov/browser-agent.git
cd browser-agent
npm install
npx playwright install chromium
cp .env.example .env   # then put your key into .env
npm run dev            # http://localhost:3000
```

`npm run goal -- "your goal"` works in the terminal, and `npm test` needs no key. [Setup](docs/SETUP.md) explains the spending limit, all settings and hosting on Render.

More: [plan and decisions](docs/PLAN.md), [browser test on Render](docs/RENDER_TEST.md).
