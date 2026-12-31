# Run the goal loop until the goal is met or cannot be met

Labels: agent

**Goal:** goal in, step by step actions, one clear ending.

- [ ] Tool loop with Claude and the browser driver
- [ ] `finish` tool with status, answer and source addresses
- [ ] Step, time and token limits, and cancellation
- [ ] Endings: `met`, `not_possible`, `not_confirmed`, `limit_reached`, `cancelled`, `error`
- [ ] Old screenshots are dropped so that the context stays small

**Done when:** a scripted fake model covers every ending in tests, and one real goal completes locally with the real model.
