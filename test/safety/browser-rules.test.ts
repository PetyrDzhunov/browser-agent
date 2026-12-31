import { createSocket } from "node:dgram";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { chromium } from "playwright";
import {
  isPrivateField,
  isWebUrl,
  onlyReadingNavigations,
  safeLaunchOptions,
} from "../../src/safety/browser-rules.ts";
import { startProxy } from "../../src/safety/proxy.ts";
import { html, testServer } from "../support/servers.ts";

const openPage = (allowedPort: () => number) =>
  Effect.gen(function* () {
    const proxy = yield* startProxy({ allow: (_, port) => port === allowedPort() });
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch(safeLaunchOptions(proxy.url))),
      (opened) => Effect.promise(() => opened.close()),
    );
    const context = yield* Effect.promise(() => browser.newContext({ serviceWorkers: "block" }));
    yield* Effect.promise(() => onlyReadingNavigations(context));
    return yield* Effect.promise(() => context.newPage());
  });

it.effect("keeps a hostile page away from other local services", () =>
  Effect.gen(function* () {
    const internal = yield* testServer(html("secret"));
    const inside = `127.0.0.1:${internal.port}`;
    const site = yield* testServer((request, response) => {
      if (request.url === "/redirect") {
        response.writeHead(302, { location: `http://${inside}/` }).end();
      } else {
        html(
          `<img src="http://${inside}/a.png"><iframe src="http://localhost:${internal.port}/"></iframe>`,
        )(request, response);
      }
    });
    const page = yield* openPage(() => site.port);
    const start = `http://127.0.0.1:${site.port}`;

    yield* Effect.promise(() => page.goto(`${start}/redirect`).catch(() => null));
    yield* Effect.promise(() => page.goto(start));
    const outcome = yield* Effect.promise(() =>
      page.evaluate(
        (host) =>
          Promise.all([
            fetch(`http://${host}/`, { mode: "no-cors" }).then(
              (reply) => (reply.type === "opaque" ? "answered" : "reached"),
              () => "failed",
            ),
            new Promise((resolve) => {
              const socket = new WebSocket(`ws://${host}/`);
              socket.onopen = () => resolve("opened");
              socket.onerror = () => resolve("failed");
            }),
          ]),
        inside,
      ),
    );
    // The page may see the proxy's own 403 as an answer; what counts is that nothing got through.
    expect(outcome[1]).toBe("failed");
    expect(internal.connections()).toBe(0);
  }),
);

it.effect("sends no WebRTC traffic around the proxy", () =>
  Effect.gen(function* () {
    let packets = 0;
    const stun = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<ReturnType<typeof createSocket>>((resolve) => {
            const socket = createSocket("udp4", () => {
              packets += 1;
            });
            socket.bind(0, "127.0.0.1", () => resolve(socket));
          }),
      ),
      (socket) => Effect.sync(() => socket.close()),
    );
    const site = yield* testServer(html("rtc"));
    const page = yield* openPage(() => site.port);
    yield* Effect.promise(() => page.goto(`http://127.0.0.1:${site.port}`));
    yield* Effect.promise(() =>
      page.evaluate(
        async (port) => {
          const peer = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${port}` }] });
          peer.createDataChannel("x");
          await peer.setLocalDescription(await peer.createOffer());
          await new Promise((resolve) => setTimeout(resolve, 1500));
        },
        (stun.address() as AddressInfo).port,
      ),
    );
    expect(packets).toBe(0);
  }),
);

it.effect("lets a search form through and stops a form that would send data", () =>
  Effect.gen(function* () {
    const methods: string[] = [];
    const site = yield* testServer((request, response) => {
      if (request.url?.startsWith("/form")) methods.push(request.method ?? "");
      html(`<form action="/form-get"><input name="q"><button id="get">go</button></form>
        <form action="/form-post" method="post"><button id="post">go</button></form>
        <form action="/form-post" method="post" target="_blank"><button id="tab">go</button></form>
        <form action="/form-post" method="post" target="inner"><button id="frame">go</button></form>
        <iframe name="inner"></iframe>`)(request, response);
    });
    const page = yield* openPage(() => site.port);
    yield* Effect.promise(async () => {
      await page.goto(`http://127.0.0.1:${site.port}`);
      await page.click("#get");
      await page.waitForURL("**/form-get?q=");
      for (const button of ["#post", "#tab", "#frame"]) {
        const fresh = await page.context().newPage();
        await fresh.goto(`http://127.0.0.1:${site.port}`);
        const stopped = page.context().waitForEvent("requestfailed", {
          predicate: (failed) => failed.method() === "POST",
        });
        await fresh.click(button);
        await stopped;
      }
    });
    expect(methods).toEqual(["GET"]);
  }),
);

it.effect("recognises private fields", () =>
  Effect.gen(function* () {
    const fields: ReadonlyArray<readonly [string, boolean]> = [
      ['<input type="password">', true],
      ['<input name="cardnumber">', true],
      ['<input autocomplete="cc-exp">', true],
      ['<input autocomplete="one-time-code">', true],
      ['<label>Security code <input name="x1"></label>', true],
      ['<input name="q" placeholder="Search">', false],
      ['<input type="search" aria-label="Search shopping results">', false],
      ["<textarea></textarea>", false],
      ['<input name="shipping">', false],
      ['<input name="opinion">', false],
      ['<input name="card_cvc">', true],
      ['<input name="cardCvc">', true],
      ['<input name="cvv2">', true],
      ['<input name="ccnumber">', true],
      ['<input name="otp_code">', true],
      ['<input id="user_pin">', true],
      ['<input aria-label="IBAN">', true],
      ['<input name="passport">', true],
      ['<label>Expiry date <input name="x2"></label>', true],
    ];
    const page = yield* openPage(() => 0);
    for (const [markup, expected] of fields) {
      yield* Effect.promise(() => page.setContent(markup));
      const field = page.locator("input, textarea");
      expect(yield* Effect.promise(() => isPrivateField(field)), markup).toBe(expected);
    }
  }),
);

it("opens only web addresses", () => {
  for (const url of ["http://example.com", "https://example.com/a?b#c"]) {
    expect(isWebUrl(url), url).toBe(true);
  }
  for (const url of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,x",
    "view-source:https://example.com",
    "chrome://version",
    "example.com",
    "",
  ]) {
    expect(isWebUrl(url), url).toBe(false);
  }
});

it("starts the browser sandboxed and without the app's secrets", () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  const options = safeLaunchOptions("http://127.0.0.1:1");
  vi.unstubAllEnvs();
  expect(options.chromiumSandbox).toBe(true);
  expect(options.env).toBeDefined();
  expect(JSON.stringify(options.env)).not.toContain("test-key");
  expect(Object.keys(options.env ?? {})).toContain("PATH");
});
