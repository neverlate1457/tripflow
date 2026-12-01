/** All provider identities, results and bookings here are synthetic. Never live evidence. */
import type { TripSnapshot } from "../services/trip-repository";
import type { TripItem, Candidate } from "../domain/models";
export const date = "2027-05-22";
const timestamp = "2027-01-01T00:00:00.000Z";
export const snapshot: TripSnapshot = {
  trip: { id: "acceptance-synthetic", name: "SYNTHETIC acceptance only", startDate: "2027-05-17", endDate: "2027-05-23", timezone: "Asia/Taipei", createdAt: timestamp, updatedAt: timestamp,
    destination: { name: "石垣島", provider: "geoapify", providerPlaceId: "synthetic-ishigaki", latitude: 24.34, longitude: 124.16 } },
  items: [{ id: "synthetic-ferry", tripId: "acceptance-synthetic", type: "transport", title: "SYNTHETIC ferry", startAt: `${date}T06:00:00.000Z`, endAt: `${date}T07:00:00.000Z`, latitude: null, longitude: null, address: null, placeId: null, provider: null, flightDetails: null, locationSource: null, originalLocationInput: null, sourceCandidateId: null, description: null, notes: null, sortOrder: 0, createdAt: timestamp, updatedAt: timestamp, flexibility: "fixed", schedulingConstraint: null, reservation: { id: "synthetic-reservation", status: "confirmed" }, transportDetails: { mode: "ferry", from: "Synthetic port A", to: "Synthetic port B" } } as TripItem],
  candidates: ["Penghu Tianhou Temple", "四眼井"].map((title, i): Candidate => ({ id: `saved-${i}`, tripId: "acceptance-synthetic", type: "place", title, estimatedDuration: 45, latitude: 23.564 + i * .001, longitude: 119.566, provider: "geoapify", placeId: `synthetic-penghu-${i}`, address: "Synthetic Magong", notes: null })),
  segmentPreferences: [], dayContexts: [],
};
const geo = (id: string, name: string, lat: number, lon: number, result_type: string, city: string, state: string, formatted = `${name}, ${city}, ${state}, Japan`, categories: string[] = []) => ({
  properties: { place_id: id, name, formatted, result_type, city, state, country: "Japan", categories, rank: { confidence: 1 }, timezone: { name: "Asia/Tokyo" } }, geometry: { type: "Point", coordinates: [lon, lat] },
});
export const geocodes = {
  fukuoka: geo("synthetic-fukuoka-city", "福岡市", 33.59, 130.40, "city", "福岡市", "福岡県", "日本福岡県福岡市"),
  ibaraki: geo("synthetic-ibaraki-fukuoka", "福岡", 36.0285506, 140.0321268, "suburb", "つくばみらい市", "茨城県", "日本茨城県つくばみらい市福岡"),
  kokura: geo("synthetic-kokura", "Kokura", 33.89, 130.88, "suburb", "北九州市", "福岡県", "日本福岡県北九州市小倉"),
  wrongKokura: geo("synthetic-ibaraki-kokura", "小倉", 36.2401266, 140.1759818, "suburb", "石岡市", "茨城県"),
  station: geo("synthetic-jr-kokura", "小倉駅", 33.8869, 130.8827, "amenity", "北九州市", "福岡県", "日本福岡県北九州市小倉駅", ["public_transport.train"]),
  otherStation: geo("synthetic-other-kokura-station", "小倉駅", 34.89, 135.78, "amenity", "宇治市", "京都府", "日本京都府宇治市小倉駅", ["public_transport.train"]),
  miyazaki: geo("synthetic-miyazaki", "宮崎市", 31.91, 131.42, "city", "宮崎市", "宮崎県"),
  penghu: geo("synthetic-penghu", "澎湖", 23.57, 119.57, "county", "馬公市", "澎湖縣", "台灣澎湖縣馬公市"),
  kurashiki: geo("synthetic-kurashiki", "倉敷市", 34.58, 133.77, "city", "倉敷市", "岡山県", "日本岡山県倉敷市"),
};
export function syntheticProviderFetch(calls: URL[]): typeof fetch {
  return async (input) => {
    const url = new URL(String(input)); calls.push(url);
    if (url.hostname !== "api.geoapify.com") throw new Error("SYNTHETIC_ONLY: unexpected outbound request");
    if (url.pathname.includes("geocode")) {
      const text = url.searchParams.get("text") ?? "";
      const features = text.includes("つくばみらい") ? [geocodes.ibaraki] : text.includes("福岡市") ? [geocodes.fukuoka] : text.includes("福岡") ? [geocodes.ibaraki, geocodes.fukuoka]
        : /駅|station|站/.test(text) ? [geocodes.otherStation, geocodes.station] : text.includes("北九州") ? [geocodes.kokura] : text.includes("小倉") ? [geocodes.wrongKokura, geocodes.kokura]
        : text.includes("宮崎") ? [geocodes.miyazaki] : text.includes("澎湖") ? [geocodes.penghu] : text.includes("倉敷") ? [geocodes.kurashiki] : [];
      return Response.json({ features });
    }
    if (url.pathname.includes("routing")) {
      const points = url.searchParams.get("waypoints")!.split("|").map(x => x.split(",").map(Number).reverse());
      return Response.json({ features: [{ properties: { time: 1800, distance: 12000 }, geometry: { type: "LineString", coordinates: points } }] });
    }
    if (url.pathname.includes("places")) {
      const filter = url.searchParams.get("filter") ?? "", cafe = url.searchParams.get("categories")?.includes("cafe");
      const [lon, lat] = filter.startsWith("circle:") ? filter.slice(7).split(",").map(Number) : filter.includes("penghu") ? [119.57, 23.57] : [131.42, 31.91];
      return Response.json({ features: Array.from({ length: cafe ? 3 : 8 }, (_, i) => geo(`synthetic-result-${i}`, `SYNTHETIC ${cafe ? "Cafe" : "Attraction"} ${i}`, lat + i * .0001, lon + i * .0001, "amenity", "Synthetic city", "Synthetic region", "Synthetic address", [cafe ? "catering.cafe" : ["entertainment.museum", "leisure.park", "tourism.attraction.viewpoint", "tourism.attraction"][i % 4]])) });
    }
    throw new Error("SYNTHETIC_ONLY: unexpected provider path");
  };
}
