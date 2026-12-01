/** Server-only, request-time configuration. Never import from client components.
 * Standalone SSR gets secrets from its launch environment; Astro dev may use .env.
 * The development fallback is absent from production and client builds.
 */
const cleanKey = (value: unknown) => typeof value === "string" ? value.trim() || undefined : undefined;

export function resolveGeoapifyKey(
  runtimeEnvironment: Record<string, unknown> = process.env,
  development = import.meta.env.DEV,
  developmentKey: unknown = import.meta.env.SSR && import.meta.env.DEV ? import.meta.env.GEOAPIFY_API_KEY : undefined,
): string | undefined {
  if (!import.meta.env.SSR) throw new Error("Geoapify configuration is server-only");
  return cleanKey(runtimeEnvironment.GEOAPIFY_API_KEY) ?? (development ? cleanKey(developmentKey) : undefined);
}
