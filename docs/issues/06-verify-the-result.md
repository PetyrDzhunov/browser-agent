# Check that the goal is really met

Labels: agent

**Goal:** "done" is checked, not claimed.

- [ ] Reject sources that were not opened in this run
- [ ] A separate check with a fresh context compares the answer with the collected page text
- [ ] End as `not_confirmed` when the check disagrees

**Done when:** a test with a made-up answer does not end as `met`.
