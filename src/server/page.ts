import { fileURLToPath } from "node:url";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse, HttpStaticServer } from "effect/http";

/** The page shows text and pictures from any web page, so it may load nothing but its own files. */
const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; " +
    "img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const headers = HttpRouter.middleware(
  (handler) => Effect.map(handler, HttpServerResponse.setHeaders(SECURITY_HEADERS)),
  { global: true },
);

export const demoPage = Layer.mergeAll(
  HttpStaticServer.layer({
    root: fileURLToPath(new URL("../../public", import.meta.url)),
    cacheControl: "no-cache",
  }),
  headers,
);
