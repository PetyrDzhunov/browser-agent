# Drive a real browser with Playwright

Labels: agent

**Goal:** a driver that can open pages, read them, click, type, scroll and take screenshots.

- [ ] Playwright actions as an Effect service, with a thin adapter to the SDK browser toolset
- [ ] Implement the toolset members that a reading agent needs
- [ ] Report open tabs and page state after each action
- [ ] Refuse uploads, downloads and script execution
- [ ] Fresh browser context per run, always closed at the end
- [ ] Clear error text the model can act on

**Done when:** tests pass against a local test site with a real Chromium.
