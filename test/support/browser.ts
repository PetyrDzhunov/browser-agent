import { Effect } from "effect";
import { openBrowser } from "../../src/browser/browser.ts";
import { testServer } from "./servers.ts";

const pages: Record<string, string> = {
  "/": `<title>Shop</title><h1>Welcome</h1><a href="/about">About us</a>
    <form action="/search"><input name="q" aria-label="Search"><button>Find</button></form>
    <select aria-label="Colour"><option value="r">Red</option><option value="b">Blue</option></select>
    <input type="checkbox" aria-label="In stock">
    <input type="password" aria-label="Password">
    <a href="/about" target="_blank">New tab</a>
    <button onclick="alert('hi')">Alert</button>`,
  "/about": `<title>About</title><nav>Menu</nav><main>${"We sell lamps. ".repeat(30)}</main>`,
  "/long": `<title>Long</title><p>${"word ".repeat(10_000)}</p>`,
  "/frame": `<title>Frame</title><iframe src="/pay"></iframe>`,
  "/pay": `<input name="cardnumber" autofocus aria-label="Number">`,
  "/hostile": `<title>Hostile</title><label contenteditable="false"><b>Your secret</b> <input type="password" id="p"></label>
    <div contenteditable aria-label="Card number"><p>edit me</p></div>
    <form action="/send" method="post"><button>Send</button></form>`,
  "/keys": `<title>Keys</title><input type="checkbox" aria-label="Start"><input type="password" id="p">
    <input aria-label="Text"><a href="/about">Review: best {lamps}</a>`,
  "/tall": `<title>Tall</title><body style="margin:0;height:5000px">
    <a href="/about" style="position:absolute;left:300px;top:100px">There</a>
    <main>Hi</main><p>Rest</p>`,
  "/stuck": `<title>Stuck</title><script>setTimeout(() => { while (true) {} }, 300)</script>`,
  "/popup": `<title>Popup</title><button onclick="setTimeout(() => window.close(), 200)">Close</button>`,
  "/unsaved": `<title>Unsaved</title><button>Edit</button>
    <script>addEventListener("beforeunload", (event) => event.preventDefault())</script>`,
  "/news": `<title>News</title><article>${"First story. ".repeat(30)}</article><article>Second story</article>`,
  "/worker": `<title>Worker</title><script>navigator.serviceWorker?.register("/sw.js")</script>`,
  "/opener": `<title>Opener</title><button onclick="window.open('/popup')">Open</button>`,
  "/sneaky": `<title>Sneaky</title><script>setTimeout(() => window.open('/about'), 1500)</script>`,
};

/** A fresh browser with access to a small test site only. */
export const start = Effect.gen(function* () {
  const requests: string[] = [];
  const site = yield* testServer((request, response) => {
    const url = request.url ?? "";
    // The first visit fails, the next ones work.
    if (url === "/flaky" && !requests.includes(url)) response.statusCode = 503;
    requests.push(url);
    response.setHeader("content-type", "text/html");
    response.end(pages[url.split("?")[0] ?? ""] ?? `<title>Results</title>${url}`);
  });
  const browser = yield* openBrowser({ allow: (_, port) => port === site.port });
  const home = `http://127.0.0.1:${site.port}`;
  /** The reference of the first line on the page that contains the text. */
  const ref = Effect.fnUntraced(function* (text: string) {
    const page = yield* browser.readPage({});
    const line = page.split("\n").find((candidate) => candidate.includes(text)) ?? "";
    return /\[ref=(\w+)\]/.exec(line)?.[1] ?? `missing: ${text} in ${page}`;
  });
  return { browser, home, ref, requests };
});
