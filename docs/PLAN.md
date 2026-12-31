# Plan: browser agent

Status: agreed direction, revised after a design review.

## Problem

A visitor types a goal in plain language. The agent opens a real browser, moves through web pages, and stops when the goal is met, or when it can say why it cannot be met. The visitor watches every step. The project is a public portfolio demo, so strangers will use it.

## Decisions

| Topic | Choice | Why |
|---|---|---|
| Language | TypeScript, strict, with [Effect](https://effect.website) for the application code | Typed errors, cancellation, resource cleanup and testable services |
| Browser | Playwright with Chromium, wrapped in an Effect service | Request interception, tests and an official Docker image |
| Model | Claude through the official SDK's browser toolset | The SDK supplies the tool definitions, URL policy hook and tool loop; we write the driver. The toolset is in beta, so the SDK version is pinned and only one thin adapter depends on it |
| Finding pages | Claude's web search tool, then the browser | Search engines refuse browsers on cloud servers. Each search costs about $0.01, so searches per run are limited |
| Model name | Set by an environment variable | Compare a cheap and a stronger model on the same goals before choosing |
| Permissions | Search and read public pages only | No logins, purchases, uploads or downloads |
| Who pays | Owner's API key, with a small daily limit | Visitors can try it without signing up |
| Hosting | Render web service, Docker, free plan | Chromium needs system packages. Chromium peaked at 260 MB of the free plan's 512 MB ([test](RENDER_TEST.md)) |

## How it works

```
page --POST /api/runs--> server --> run manager --> agent loop <--> Claude
  ^                                                   |
  '------------ live events (SSE) ------------- browser driver --> Chromium
```

1. The server checks the goal and the limits, then starts a run.
2. The agent loop sends the goal to Claude and runs the browser actions that Claude asks for.
3. The driver performs each action and reports the page state and a screenshot.
4. Each step is streamed to the page as an event.
5. The run ends by calling one of our own tools, `finish`, with a status, an answer and the page addresses that support it.

## When is the goal met?

"The model stopped talking" is not proof. A run is successful only when:

- the agent calls `finish` with status `met`, an answer and at least one source address, and
- the code confirms that every source address was really opened and read in this run, and
- a separate check, with a fresh context, agrees that the collected page text supports the answer.

If the check disagrees, the agent hears why and may try once more. If the second check disagrees too, the run ends as `not_confirmed`. The first version had no second try, but in the [measurements](MEASUREMENTS.md) right answers were rejected for an extra detail that the page didn't show. Other endings: `not_possible`, `limit_reached`, `cancelled`, `error`.

## Safety

Web pages are untrusted: a page may contain text written to steer the agent.

- Only `http` and `https`. Private, loopback and link-local addresses are refused, including after a redirect and after name lookup.
- All browser traffic goes through a small local proxy. It looks the name up, refuses private addresses and connects to the exact address it checked. This covers redirects, page resources and WebSockets in one place. Direct WebRTC traffic is disabled.
- No script execution tool, uploads or downloads. Password and payment fields are refused by the driver.
- Page navigations must be GET requests; others are refused. Requests that a page's own script sends in the background are a known limit, measured in the evals.
- Every run has a fresh browser context with no saved sessions.
- The API key never enters the browser process's environment, a log or an event.

## Limits

The real guarantee is a spending limit in the Claude Console, on a separate workspace and key used only by this demo. It must be set before the key is added to Render.

The server adds its own limits: one run at a time, step, time and token limits per run (the check included), a per-visitor rate limit, and a daily cap counted from the token usage that the API returns. The server's counters are best effort, because a free Render service loses them when it sleeps.

## Tests

- Driver and safety rules: against a small local test site, with a real Chromium.
- Agent loop: with a scripted fake model, so that tests are free and repeatable.
- Goal evals: a short list of real goals run by hand, recording success, steps, time and cost for each model.

## When the demo is asleep, busy or out of budget

The page can replay a saved real run, clearly labelled as a recording. The README has a short recording too, for when the service itself is waking up.

## Not in the first version

Accounts, saved history, several runs at once, logging in to sites, a browser extension.
