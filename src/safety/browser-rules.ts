import type { BrowserContext, LaunchOptions, Locator } from "playwright";

/** Launch options that leave Chromium no way around the proxy. */
export const safeLaunchOptions = (proxyUrl: string): LaunchOptions => ({
  // "<-loopback>" removes Chromium's built-in exception for localhost.
  proxy: { server: proxyUrl, bypass: "<-loopback>" },
  // Playwright turns Chromium's own sandbox off unless it is asked for.
  chromiumSandbox: true,
  args: [
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-quic",
    "--disable-dev-shm-usage",
    "--disable-gpu",
  ],
  // The browser gets no secrets: only what it needs to start.
  env: Object.fromEntries(
    ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT", "PLAYWRIGHT_BROWSERS_PATH"].flatMap(
      (name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]),
    ),
  ),
});

/** The only addresses the agent may open. "file:" and others would never reach the proxy. */
export const isWebUrl = (url: string): boolean =>
  ["http:", "https:"].includes(URL.parse(url)?.protocol ?? "");

/** Page navigations may only read: a form that would POST is stopped before it is sent. */
export const onlyReadingNavigations = (
  context: BrowserContext,
  onRefused: () => void = () => {},
): Promise<unknown> =>
  context.route("**/*", (route) => {
    const request = route.request();
    if (!request.isNavigationRequest() || request.method() === "GET") return route.fallback();
    onRefused();
    return route.abort("blockedbyclient");
  });

const PRIVATE_FIELD =
  /pass ?(word|code|phrase|port)|\b(pwd|otp|pin|cvc|cvv|csc|iban|ssn|egn)\d*\b|one time code|card ?(number|num|no|holder|code)\b|\bcc ?(name|number|num|exp|csc|type)|security ?code|\bexpir(y|ation)|national ?id|social security/i;

/** "cardCvc", "card_cvc" and "card-cvc" all become separate words. */
const words = (text: string) => text.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");

/** True for a password, payment or identity field, which the agent must never fill in. */
export const isPrivateField = (field: Locator): Promise<boolean> =>
  field
    .evaluate((element) => {
      // Playwright fills the field itself, or the editable text or the label's field around it.
      const around = element.matches("input, textarea, select")
        ? element
        : (element as HTMLElement).isContentEditable
          ? element.closest("[contenteditable]")
          : element.closest("label")?.control;
      const input = (around ?? element) as HTMLInputElement;
      const labels = Array.from(input.labels ?? [], (label) => label.textContent);
      const names = ["name", "id", "autocomplete", "placeholder", "aria-label"];
      return {
        type: input.type,
        text: [...names.map((name) => input.getAttribute(name)), ...labels].join(" "),
      };
    })
    .then(({ type, text }) => type === "password" || PRIVATE_FIELD.test(words(text)));
