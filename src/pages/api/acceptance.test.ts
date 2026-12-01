import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
// Explicitly isolated connection: every handler/repository in this module receives
// only this in-memory database, regardless of any inherited environment variable.
vi.mock("@/db/client", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const schema = await import("@/db/schema");
  const sqlite = new Database(":memory:"); sqlite.pragma("foreign_keys = ON");
  const database = drizzle(sqlite, { schema });
  return { getDb: () => database };
});
import { getDb } from "@/db/client";
import { SqliteTripRepository } from "@/services/sqlite-trip-repository";
import { HttpPlanningAIClient } from "@/services/client-planning-ai";
import { HttpPlaceDiscoveryClient } from "@/services/client-place-discovery";
import { createPlannerStore } from "@/stores/planner-store";
import type { TripSnapshot } from "@/services/trip-repository";
import { POST as planning } from "./ai/planning-intent";
import { POST as discover } from "./places/discover";
import { demoTrip, demoItems, demoCandidates } from "@/data/demo-trip";
import { snapshot, date, geocodes, syntheticProviderFetch } from "@/testing/acceptance-fixtures";
const repository = new SqliteTripRepository();
let calls: URL[] = [];
const handlerFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(new URL(String(input), "http://127.0.0.1:14329"), init);
  return (request.url.includes("planning-intent") ? planning : discover)({ request } as never);
};
const ai = new HttpPlanningAIClient(handlerFetch), places = new HttpPlaceDiscoveryClient(handlerFetch);
async function search(message: string) {
  const result = await ai.interpret(snapshot.trip.id, date, message);
  expect(result.provenance.producerType).toBe("tripflow_deterministic");
  if (result.interpretation.status !== "resolved" || result.interpretation.intent.type !== "discover_places") throw new Error("Expected discovery");
  return places.discover(snapshot.trip.id, result.interpretation.intent, undefined, result.requestId, message);
}
function chosen(result: Awaited<ReturnType<typeof search>>, id: string) {
  if (result.status !== "clarification_required") throw new Error("Expected geographic clarification");
  const candidate = result.candidates.find(x => x.providerPlaceId === id);
  expect(candidate).toBeDefined();
  return places.resume(result.clarificationToken, candidate!.candidateId);
}
beforeAll(() => {
  for (const file of readdirSync("drizzle").filter(x => x.endsWith(".sql")).sort())
    for (const statement of readFileSync(`drizzle/${file}`, "utf8").split("--> statement-breakpoint")) if (statement.trim()) getDb().$client.exec(statement);
});
beforeEach(async () => {
  calls = [];
  vi.stubEnv("GEOAPIFY_API_KEY", "SYNTHETIC-NOT-A-KEY");
  vi.stubEnv("PLANNING_AI_PROVIDER", "ollama");
  vi.stubEnv("OLLAMA_BASE_URL", "http://127.0.0.1:14330");
  vi.stubEnv("PLANNING_AI_RERANK_ENABLED", "false");
  vi.stubGlobal("fetch", syntheticProviderFetch(calls));
  await repository.saveTrip(structuredClone(snapshot));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("Ask TripFlow client/API/provider acceptance using explicit in-memory SQLite", () => {
  it("C01 blocks wrong-area routes and cafes, then preserves both endpoint confirmations", async () => {
    const first = await search("福岡到小倉沿途咖啡廳");
    expect(first).toMatchObject({ status: "clarification_required", corridorEndpoint: "origin" });
    expect(calls.every(x => x.pathname.includes("geocode"))).toBe(true);
    const second = await chosen(first, geocodes.fukuoka.properties.place_id);
    expect(second).toMatchObject({ status: "clarification_required", corridorEndpoint: "destination" });
    expect(calls.every(x => x.pathname.includes("geocode"))).toBe(true);
    const final = await chosen(second, geocodes.kokura.properties.place_id);
    expect(final.status).toBe("ready");
    if (final.status !== "ready") throw new Error("Expected ready");
    expect(final.suggestions.length).toBeGreaterThan(0);
    for (const suggestion of final.suggestions) {
      expect(suggestion.place.location.latitude).toBeLessThan(34.1);
      expect(suggestion.place.location.longitude).toBeLessThan(131.1);
    }
    expect(calls.find(x => x.pathname.includes("routing"))?.searchParams.get("waypoints")).toBe("33.59,130.4|33.89,130.88");
    expect(calls.filter(x => x.pathname.includes("routing")).every(x => !x.searchParams.get("waypoints")?.includes("140."))).toBe(true);
  });
  it.each([
    ["茨城県つくばみらい市福岡到岡山県倉敷市沿途咖啡廳", "36.0285506,140.0321268|34.58,133.77"],
    ["福岡市到岡山県倉敷市沿途咖啡廳", "33.59,130.4|34.58,133.77"],
  ])("retains qualified locality and cross-prefecture endpoint evidence: %s", async (message, waypoints) => {
    expect((await search(message)).status).toBe("ready");
    expect(calls.find(x => x.pathname.includes("routing"))?.searchParams.get("waypoints")).toBe(waypoints);
  });
  it("asks for confirmation when only minor-locality namesakes are returned", async () => {
    const fetcher = syntheticProviderFetch(calls);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.includes("geocode")) return Response.json({ features: [url.searchParams.get("text")?.includes("福岡") ? geocodes.ibaraki : geocodes.wrongKokura] });
      return fetcher(input, init);
    });
    const result = await search("福岡到小倉沿途咖啡廳");
    expect(result).toMatchObject({ status: "clarification_required", corridorEndpoint: "origin" });
    expect(calls).toHaveLength(0);
  });
  it("retains explicit JR Kokura station selection", async () => {
    const first = await search("福岡市到小倉站沿途咖啡廳");
    expect(first.status).toBe("clarification_required");
    expect((await chosen(first, geocodes.station.properties.place_id)).status).toBe("ready");
    expect(calls.find(x => x.pathname.includes("routing"))?.searchParams.get("waypoints")).toBe("33.59,130.4|33.8869,130.8827");
  });
  it.each(["宮崎市景點", "推薦宮崎市景點", "澎湖景點"])("bypasses Ollama and preserves explicit search geography: %s", async message => {
    const result = await search(message);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("Expected ready");
    expect(result.suggestions).toHaveLength(8);
    expect(result.context?.anchor.latitude).toBeCloseTo(message.includes("澎湖") ? 23.57 : 31.91);
    expect(calls.every(x => x.hostname === "api.geoapify.com")).toBe(true);
    expect(calls.some(x => x.searchParams.get("text")?.includes("石垣"))).toBe(false);
  });
  it("attributes geographic provider network failure to the place provider and retains safe retry", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("synthetic transport failure"); });
    await expect(search("宮崎市景點")).rejects.toThrow("Place provider failed");
    vi.stubGlobal("fetch", syntheticProviderFetch(calls));
    expect((await search("宮崎市景點")).status).toBe("ready");
  });
  it("does not initialize an unconfigured model for canonical saved candidates", async () => {
    vi.stubEnv("PLANNING_AI_PROVIDER", "openai"); vi.stubEnv("OPENAI_API_KEY", "");
    const result = await ai.interpret(snapshot.trip.id, date, "把這兩個想去的地方安排到 2027-05-22 13:00-17:00");
    expect(result.interpretation).toMatchObject({ status: "resolved", intent: { type: "insert_candidates" } });
    expect(calls).toHaveLength(0);
  });
  it("preserves requested geography after provider failure and retry", async () => {
    vi.stubGlobal("fetch", async () => new Response("synthetic outage", { status: 503 }));
    await expect(search("宮崎市景點")).rejects.toThrow("Place provider failed");
    vi.stubGlobal("fetch", syntheticProviderFetch(calls));
    expect((await search("宮崎市景點")).status).toBe("ready");
  });
  it.each(["timeout", "malformed", "unavailable"])("classifies actual Ollama transport/parse path: %s", async failure => {
    vi.stubEnv("OLLAMA_PLANNING_TIMEOUT_MS", "5");
    vi.stubGlobal("fetch", async (_input: unknown, init?: RequestInit) => {
      if (failure === "timeout") return new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      if (failure === "malformed") return Response.json({ message: { content: "not json" } });
      return new Response("outage", { status: 503 });
    });
    const response = await handlerFetch("/api/ai/planning-intent", { method: "POST", body: JSON.stringify({ tripId: snapshot.trip.id, selectedDate: date, message: "請依照天氣評估適合我的宮崎市景點" }) });
    const body = await response.json();
    expect(response.status).toBe(failure === "timeout" ? 504 : failure === "malformed" ? 422 : 503);
    expect(body.provenance.producerType).toBe("llm");
    expect(body.provenance.producerStage).toBe("provider_invocation");
    expect(body.error).toContain(failure === "timeout" ? "timed out" : failure === "malformed" ? "invalid planning interpretation" : "unavailable");
    expect((await repository.getTrip(snapshot.trip.id))?.items).toEqual(snapshot.items);
  });
  it.each([1, 2])("previews %i saved places, writes only on Apply and preserves fixed ferry", async count => {
    const initial = structuredClone(snapshot); initial.candidates = initial.candidates.slice(0, count);
    await repository.saveTrip(initial);
    const result = await ai.interpret(initial.trip.id, date, `把這${count === 1 ? "一" : "兩"}個想去的地方安排到 2027-05-22 13:00-17:00`);
    expect(result.provenance.producerType).toBe("tripflow_deterministic"); expect(calls).toHaveLength(0);
    const intent = result.interpretation.status === "resolved" ? result.interpretation.intent : null;
    expect(intent).toMatchObject({ type: count === 1 ? "insert_candidate" : "insert_candidates", date, timeWindow: { start: "13:00", end: "17:00" } });
    const saves: TripSnapshot[] = [];
    const store = createPlannerStore({ loadTrip: async () => initial, saveTrip: async value => { saves.push(structuredClone(value)); await repository.saveTrip(value); } }, undefined,
      { route: async () => { throw new Error("Unexpected route"); }, estimate: async () => ({ provider: "synthetic", durationSeconds: 300, distanceMeters: 200 }) } as never);
    await store.getState().hydrate(initial.trip.id); store.getState().setSelectedDate(date);
    if (intent?.type === "insert_candidate") await store.getState().findCandidateTime(intent.candidateId, { date: intent.date, timeWindow: intent.timeWindow });
    else if (intent?.type === "insert_candidates") await store.getState().findCandidatesTime(intent.candidateIds, { date: intent.date, timeWindow: intent.timeWindow });
    expect(store.getState().solverResult?.status).toBe("ready"); expect(saves).toHaveLength(0);
    expect((await repository.getTrip(initial.trip.id))?.items).toEqual(initial.items);
    expect(store.getState().proposalPreview!.changes).toHaveLength(count);
    for (const change of store.getState().proposalPreview!.changes) {
      expect(change.type).toBe("schedule_candidate");
      if (change.type === "schedule_candidate") {
        expect(change.startAt >= `${date}T05:00:00.000Z`).toBe(true);
        expect(change.endAt <= `${date}T09:00:00.000Z`).toBe(true);
        expect(change.endAt <= initial.items[0].startAt || change.startAt >= initial.items[0].endAt).toBe(true);
      }
    }
    await store.getState().applyProposal(); expect(saves).toHaveLength(1);
    const after = await repository.getTrip(initial.trip.id);
    expect(after?.items.find(x => x.id === "synthetic-ferry")).toEqual(initial.items[0]);
    expect(after?.items).toHaveLength(count + 1); expect(after?.candidates).toHaveLength(0);
  });
  it("preserves general itinerary repair on the semantic provider route", async () => {
    const outbound = vi.fn(async () => Response.json({ message: { content: JSON.stringify({ status: "resolved", intent: { type: "repair_day", date } }) } }));
    vi.stubGlobal("fetch", outbound);
    const result = await ai.interpret(snapshot.trip.id, date, "重新安排今天既有行程");
    expect(result.provenance.producerType).toBe("llm");
    expect(result.interpretation).toMatchObject({ status: "resolved", intent: { type: "repair_day", date } });
    expect(outbound).toHaveBeenCalledTimes(1);
  });
  it("keeps the requested afternoon window after structured model repair", async () => {
    let turn = 0;
    vi.stubGlobal("fetch", async () => Response.json({ message: { content: JSON.stringify({ status: "resolved", intent: turn++ === 0 ? { type: "repair_day", date, categories: [] } : { type: "repair_day", date } }) } }));
    const result = await ai.interpret(snapshot.trip.id, date, "安排下午行程");
    expect(result.provenance.producerStage).toBe("structured_output_repair");
    expect(result.interpretation).toMatchObject({ status: "resolved", intent: { type: "repair_day", date, timeWindow: { start: "12:00", end: "18:00" } } });
  });
  it.each([
    { type: "repair_day", date, categories: [] },
    { type: "repair_day", date, preferences: { pace: "compact", themes: [] } },
    { type: "repair_day", date, targetItemId: "nonexistent", targetStartTime: "15:00" },
    { type: "repair_day", date, targetItemId: "synthetic-ferry" },
    { type: "delete_trip", date },
    { type: "repair_day", date, timeWindow: { start: "09:00", end: "10:00" } },
    { type: "repair_day", date: "2027-05-23" },
  ])("keeps repaired invalid fields/targets/intent/date/window strict: %j", async invalid => {
    let turn = 0;
    vi.stubGlobal("fetch", async () => Response.json({ message: { content: JSON.stringify({ status: "resolved", intent: turn++ === 0 ? { type: "repair_day", date, categories: [] } : invalid }) } }));
    const response = await handlerFetch("/api/ai/planning-intent", { method: "POST", body: JSON.stringify({ tripId: snapshot.trip.id, selectedDate: date, message: "安排下午行程" }) });
    expect(response.status).toBe(422);
    expect((await repository.getTrip(snapshot.trip.id))?.items).toEqual(snapshot.items);
  });
  it("repairs a real-model-shaped invented target without moving the fixed ferry", async () => {
    let turn = 0;
    vi.stubGlobal("fetch", async () => Response.json({ message: { content: JSON.stringify({ status: "resolved", intent: turn++ === 0 ? { type: "repair_day", date, timeWindow: { start: "12:00", end: "18:00" }, targetItemId: "synthetic-ferry", targetStartTime: "12:00" } : { type: "repair_day", date } }) } }));
    const result = await ai.interpret(snapshot.trip.id, date, "安排下午行程");
    expect(result.provenance.producerStage).toBe("structured_output_repair");
    expect(result.interpretation).toMatchObject({ status: "resolved", intent: { type: "repair_day", date, timeWindow: { start: "12:00", end: "18:00" } } });
    if (result.interpretation.status === "resolved") expect(result.interpretation.intent).not.toHaveProperty("targetItemId");
    expect((await repository.getTrip(snapshot.trip.id))?.items).toEqual(snapshot.items);
  });
  it.each(["2026-10-24", "2026-10-25"])("schedules exact seeded Cape Manzamo prompt with selected today %s and writes only on Apply", async selectedDate => {
    const initial = { trip: structuredClone(demoTrip), items: structuredClone(demoItems), candidates: structuredClone(demoCandidates), segmentPreferences: [] };
    await repository.saveTrip(initial);
    const result = await ai.interpret(demoTrip.id, selectedDate, "把 Cape Manzamo 排在今天 13:00 到 17:00 之間");
    expect(result.provenance.producerType).toBe("tripflow_deterministic"); expect(calls).toHaveLength(0);
    expect(result.interpretation).toMatchObject({ status: "resolved", intent: { type: "insert_candidate", candidateId: "candidate-1", date: selectedDate, timeWindow: { start: "13:00", end: "17:00" } } });
    const saves: TripSnapshot[] = [];
    const store = createPlannerStore({ loadTrip: async () => initial, saveTrip: async value => { saves.push(structuredClone(value)); await repository.saveTrip(value); } }, undefined,
      { route: async () => { throw new Error("No live routing"); }, estimate: async () => ({ provider: "synthetic", durationSeconds: 300, distanceMeters: 200 }) } as never);
    await store.getState().hydrate(demoTrip.id); store.getState().setSelectedDate(selectedDate);
    await store.getState().findCandidateTime("candidate-1", { date: selectedDate, timeWindow: { start: "13:00", end: "17:00" } });
    expect(store.getState().solverResult?.status).toBe("ready"); expect(saves).toHaveLength(0);
    expect(store.getState().tripItems).toEqual(initial.items);
    const change = store.getState().proposalPreview!.changes[0]; expect(change.type).toBe("schedule_candidate");
    if (change.type === "schedule_candidate") { expect(change.startAt >= `${selectedDate}T04:00:00.000Z`).toBe(true); expect(change.endAt <= `${selectedDate}T08:00:00.000Z`).toBe(true); expect(Date.parse(change.endAt)-Date.parse(change.startAt)).toBe(90*60000); }
    await store.getState().applyProposal(); expect(saves).toHaveLength(1);
    const after = (await repository.getTrip(demoTrip.id))!;
    for (const original of initial.items) expect(after.items.find(x => x.id === original.id)).toMatchObject(original);
    expect(after.items).toHaveLength(initial.items.length+1); expect(after.candidates).toHaveLength(0);
  });
  it("clarifies ambiguous candidate count without model calls or mutation", async () => {
    const result = await ai.interpret(snapshot.trip.id, date, "把這一個想去的地方安排到 2027-05-22 13:00-17:00");
    expect(result.interpretation).toMatchObject({ status: "clarification_required", selectionMode: "single", candidateScheduling: { date, timeWindow: { start: "13:00", end: "17:00" } } }); expect(calls).toHaveLength(0);
    expect((await repository.getTrip(snapshot.trip.id))?.items).toEqual(snapshot.items);
  });
});
