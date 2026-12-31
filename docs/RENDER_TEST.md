# Can Render's free plan run the browser?

Measured on 31 December 2026 with a small test app (removed since, see the history of `spike/render`): free plan, 512 MB of memory, 0.1 CPU, Frankfurt, Chromium headless shell from Playwright 1.66.1.

**Yes.** Memory peaked at 260 MB, which leaves room for the agent itself. It is slow, but usable for a demo.

| What | Result |
| --- | --- |
| Memory before starting Chromium | 60 MB |
| Highest memory use | 260 MB |
| Starting Chromium | 2 to 3 seconds |
| Loading a page and taking a screenshot | 5 to 18 seconds |
| Chromium's own sandbox | works |

## Search pages mostly refuse a cloud server

| Search page | Result |
| --- | --- |
| Bing | loads, but without any results |
| DuckDuckGo | no answer |
| Brave Search | asks for a CAPTCHA |
| Mojeek | refuses automated searches |
| Wikipedia search | works |

The agent does not try to get around these blocks. It finds its starting pages with Claude's web search tool instead, and uses the browser to open and read them.
