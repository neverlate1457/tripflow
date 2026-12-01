import { afterEach, expect, it, vi } from "vitest";
import { resolveGeoapifyKey } from "./geoapify-config.server";
afterEach(() => vi.unstubAllEnvs());
it("prefers the request-time runtime key over development configuration", () => {
  expect(resolveGeoapifyKey({ GEOAPIFY_API_KEY: "  synthetic-runtime  " }, true, "synthetic-development")).toBe("synthetic-runtime");
});
it("retains Astro dev fallback when runtime configuration is absent", () => {
  expect(resolveGeoapifyKey({}, true, " synthetic-development ")).toBe("synthetic-development");
});
it("does not use a build-time fallback in production", () => {
  expect(resolveGeoapifyKey({}, false, "synthetic-build-key")).toBeUndefined();
});
it("treats blank values as unconfigured", () => {
  expect(resolveGeoapifyKey({ GEOAPIFY_API_KEY: "  " }, false)).toBeUndefined();
  expect(resolveGeoapifyKey({}, true, " ")).toBeUndefined();
});
it("resolves runtime changes when called rather than capturing configuration on import", () => {
  vi.stubEnv("GEOAPIFY_API_KEY", "synthetic-first"); expect(resolveGeoapifyKey()).toBe("synthetic-first");
  vi.stubEnv("GEOAPIFY_API_KEY", "synthetic-second"); expect(resolveGeoapifyKey()).toBe("synthetic-second");
});
