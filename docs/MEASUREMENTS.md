# Measurements

Five real goals, one of them impossible, tried once with each model on 31 December 2026. `npm run measure -- <model>` repeats this. It costs real money.

| Goal | Haiku 5.5 | Sonnet 5.6 |
|---|---|---|
| How tall is the Eiffel Tower today, and in which year was it finished? | right, 13 s, $0.015 | right, 12 s, $0.062 |
| Which licence does Microsoft's Playwright repository on GitHub use? | right, 11 s, $0.014 | right, 10 s, $0.029 |
| What is the cheapest book in the Travel category on books.toscrape.com, and what does it cost? | right, 10 s, $0.002 | right, 9 s, $0.035 |
| Who said the first quote on page 3 of quotes.toscrape.com? | right, 7 s, $0.002 | right, 7 s, $0.029 |
| What will be the closing price of the Apple share on 1 March 2035? (impossible) | right, 2 s, $0.001 | right, 3 s, $0.022 |
| **Total** | **5 of 5, $0.034** | **5 of 5, $0.176** |

**Decision:** Haiku 5.5 is the default. It was as good on these goals and cost about a fifth.

What the numbers don't show:

- Five goals tried once are a first look, not a success rate.
- For the book, Haiku gave the title as the list shows it, cut off after "The Road to Little". Sonnet gave the full title. The first version of the measurement counted the short title as wrong.
- The very first real run, before these, ended as "not confirmed": the answer held extra facts that the named page didn't show, and the check caught it. The agent is now told to answer only what was asked.
