# Limit use and cost for a public demo

Labels: server, security

**Goal:** strangers cannot run up the bill.

- [ ] One run at a time, with a clear "busy" answer
- [ ] Per-visitor rate limit that sees the real visitor behind Render's proxy
- [ ] Token limit per run, checked before each model call, the final check included
- [ ] Daily spending cap counted from real token usage
- [ ] Cost shown for each run
- [ ] Setup guide: separate Claude Console workspace and key with a small spending limit, set before the key goes into Render

**Done when:** tests show that each limit stops a run.
