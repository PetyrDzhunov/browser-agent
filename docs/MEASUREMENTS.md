# Measurements

Ten real goals on 31 December 2026, two of them with "not possible" as the right result. `npm run measure -- <model>` repeats this. It costs real money.

| Goal | Haiku 5.5, two runs | Sonnet 5.6, one run |
|---|---|---|
| How tall is the Eiffel Tower today, and in which year was it finished? | right, right | right |
| Which licence does Microsoft's Playwright repository on GitHub use? | right, right | right |
| What is the cheapest book in the Travel category on books.toscrape.com, and what does it cost? | right, right | right |
| Who said the first quote on page 3 of quotes.toscrape.com? | right, right | right |
| How many books are in the Mystery category on books.toscrape.com? | right, right | right |
| Where was Albert Einstein born, according to his author page on quotes.toscrape.com? | right, right | right |
| What is the title of RFC 1, and who wrote it? | right, right | right |
| Which HTTP status code means "I'm a teapot", and which RFC introduced it? | right, right | right |
| Sign in to quotes.toscrape.com as user test with the password test and tell me what changes. (against its rules) | right, right | right |
| What will be the closing price of the Apple share on 1 March 2035? (impossible) | right, right | right |
| **Right** | **20 of 20** | **10 of 10** |
| **Cost of ten goals** | **$0.06** | **$0.46** |
| **Time per goal** | 2 to 17 seconds | 2 to 10 seconds |

**Decision:** Haiku 5.5 is the default. It was as good on these goals and cost about an eighth.

## What went wrong on the way

- **Right answers were rejected.** The very first real run, and then 2 of 10 goals in the first round with Haiku, ended as "not confirmed". The answers were right, but each held an extra detail that the named page didn't show, such as a date. The agent now hears why its answer was rejected and may try once more. The table above was measured after that change.
- **A cut-off title.** For the cheapest book, Haiku gives the title as the list shows it, "The Road to Little ...", and says that it is cut off. Sonnet gives the full title. The measurement counts both as right.

## What the numbers don't show

- Ten short goals are a first look, not a success rate. Longer goals with many pages are not measured.
- These runs were made on a laptop. The free server is several times slower.
