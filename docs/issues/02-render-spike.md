# Test Chromium on Render's free plan before building on it

Labels: deploy, risk

**Goal:** find out early whether 512 MB of memory and 0.1 CPU can run the demo, and which sites block a cloud browser.

- [ ] Docker image that opens a fixed list of 3 or 4 sites, including the planned search page
- [ ] Record peak memory, load time and whether the site blocked the browser
- [ ] No API key, and no addresses accepted from visitors
- [ ] Write the numbers and the decision in this issue

**Done when:** there is a measured yes or no for the free plan.
