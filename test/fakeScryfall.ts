import { vi } from "vitest";
import { SCRYFALL_API, clearScryfallCache } from "../worker/scryfall";

/**
 * A stand-in for Scryfall, so tests never reach the real one. It knows a few
 * cards. Exact lookups of names it doesn't know answer 503 (as if Scryfall were
 * down), so older tests with made-up commanders like "C" still save, unchecked.
 * Names in TYPOS and names starting with "Not a card" are definitely not cards.
 */
interface FakeCard {
  name: string;
  color_identity: string[];
  commander: boolean;
  background?: boolean;
}

export const CARDS: FakeCard[] = [
  { name: "Lathril, Blade of the Elves", color_identity: ["B", "G"], commander: true },
  { name: "Wilhelt, the Rotcleaver", color_identity: ["U", "B"], commander: true },
  { name: "Thrasios, Triton Hero", color_identity: ["G", "U"], commander: true },
  { name: "Tymna the Weaver", color_identity: ["W", "B"], commander: true },
  { name: "Atraxa, Praetors' Voice", color_identity: ["W", "U", "B", "G"], commander: true },
  { name: "Karn, Legacy Reforged", color_identity: [], commander: true },
  { name: "Candlekeep Sage", color_identity: ["U"], commander: false, background: true },
  { name: "Llanowar Elves", color_identity: ["G"], commander: false },
];

const TYPOS: Record<string, string> = { lathrill: "Lathril, Blade of the Elves" };

export const scryfall = { calls: [] as string[], down: false };

const find = (name: string) => CARDS.find((c) => c.name.toLowerCase() === name.toLowerCase());
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const notFound = () => reply(404, { object: "error", status: 404 });

function answer(url: URL): Response {
  if (scryfall.down) return reply(503, { object: "error", status: 503 });
  if (url.pathname === "/cards/named") {
    const name = url.searchParams.get("fuzzy") ?? "";
    const card = find(name) ?? find(TYPOS[name.toLowerCase()] ?? "");
    return card ? reply(200, card) : notFound();
  }
  if (url.pathname !== "/cards/search") return notFound();

  const q = url.searchParams.get("q") ?? "";
  const allowed = (c: FakeCard) => c.commander || (q.includes("t:background") && !!c.background);
  const exact = /!"([^"]*)"/.exec(q);
  if (exact) {
    const name = exact[1]!;
    const card = find(name);
    if (card) return allowed(card) ? reply(200, { data: [card] }) : notFound();
    if (TYPOS[name.toLowerCase()] || name.startsWith("Not a card")) return notFound();
    return reply(503, { object: "error", status: 503 });
  }
  const part = (/name:"([^"]*)"/.exec(q)?.[1] ?? "").toLowerCase();
  const data = CARDS.filter((c) => allowed(c) && c.name.toLowerCase().includes(part));
  return data.length ? reply(200, { data }) : notFound();
}

export function installFakeScryfall() {
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== SCRYFALL_API) return realFetch(input, init);
    scryfall.calls.push(url.pathname + url.search);
    return answer(url);
  });
}

export function resetFakeScryfall() {
  scryfall.calls.length = 0;
  scryfall.down = false;
  clearScryfallCache();
}
