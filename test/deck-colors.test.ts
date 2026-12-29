import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { CommanderSuggestions, Deck, Game } from "../shared/types";
import { checkUncheckedDecks } from "../worker/deckColors";
import { scryfall } from "./fakeScryfall";
import { addDeck, addPlayer, addPod, addUser } from "./helpers";

const ME = "alex@example.com";

function call(path: string, init: { method?: string; json?: unknown } = {}) {
  return exports.default.fetch(
    new Request(`https://podlog.test/api${path}`, {
      method: init.method ?? "GET",
      headers: { "x-podlog-dev-user": ME, ...(init.json ? { "content-type": "application/json" } : {}) },
      body: init.json ? JSON.stringify(init.json) : undefined,
    }),
  );
}

async function setup() {
  const userId = await addUser(ME, "Alex");
  const podId = await addPod("Pod", userId);
  const playerId = await addPlayer("Alex", podId);
  await env.DB.prepare("UPDATE players SET user_id = ? WHERE id = ?").bind(userId, playerId).run();
  return { userId, podId, playerId };
}

/** Alex's own decks (Alex has an account and is linked to a player). */
const saveDeck = (_podId: number, { ownerId: _owner, ...json }: Record<string, unknown>, id?: number) =>
  call(`/me/decks${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", json });

describe("commander suggestions", () => {
  it("suggests commanders by name with their colors, and backgrounds only for partners", async () => {
    await setup();
    const get = async (q: string, partner = false) =>
      (await (await call(`/commanders?q=${encodeURIComponent(q)}${partner ? "&partner=1" : ""}`)).json()) as CommanderSuggestions;

    expect(await get("lath")).toEqual({ available: true, suggestions: [{ name: "Lathril, Blade of the Elves", colorIdentity: "BG" }] });
    expect((await get("elves")).suggestions.map((s) => s.name)).toEqual(["Lathril, Blade of the Elves"]); // not Llanowar Elves
    expect((await get("candlekeep")).suggestions).toEqual([]);
    expect((await get("candlekeep", true)).suggestions).toEqual([{ name: "Candlekeep Sage", colorIdentity: "U" }]);
    expect((await get("karn")).suggestions[0]!.colorIdentity).toBe("");
    expect(await get("l")).toEqual({ available: true, suggestions: [] }); // too short to search
    expect(scryfall.calls.filter((c) => c.includes("lath")).length).toBe(1);
    await get("lath");
    expect(scryfall.calls.filter((c) => c.includes("lath")).length).toBe(1); // remembered

    scryfall.down = true;
    expect(await get("thras")).toEqual({ available: false, suggestions: [] });
  });

  it("needs sign-in", async () => {
    const res = await exports.default.fetch(new Request("https://podlog.test/api/commanders?q=lath"));
    expect(res.status).toBe(401);
  });
});

describe("saving a deck checks its commanders", () => {
  it("stores the official spelling and the combined colors", async () => {
    const { podId, playerId } = await setup();
    const res = await saveDeck(podId, { ownerId: playerId, name: "Partners", commander: "thrasios, triton hero", partnerCommander: "TYMNA THE WEAVER" });
    expect(res.status).toBe(201);
    const { deck } = (await res.json()) as { deck: Deck };
    expect(deck).toMatchObject({ commander: "Thrasios, Triton Hero", partnerCommander: "Tymna the Weaver", colorIdentity: "WUBG", commanderStatus: "ok" });

    const bg = (await (await saveDeck(podId, { ownerId: playerId, name: "Karn", commander: "Karn, Legacy Reforged", partnerCommander: "Candlekeep Sage" })).json()) as { deck: Deck };
    expect(bg.deck.colorIdentity).toBe("U");
  });

  it("refuses names that aren't commanders, with a helpful message", async () => {
    const { podId, playerId } = await setup();
    const typo = await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "Lathrill" });
    expect(typo.status).toBe(400);
    expect(await typo.json()).toEqual({ error: 'No commander called "Lathrill". Did you mean Lathril, Blade of the Elves?', field: "commander" });

    const notCommander = await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "Llanowar Elves" });
    expect(await notCommander.json()).toEqual({ error: "Llanowar Elves can't be a commander", field: "commander" });

    const bgAlone = await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "Candlekeep Sage" });
    expect(((await bgAlone.json()) as { field: string }).field).toBe("commander");

    const badPartner = await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "Lathril, Blade of the Elves", partnerCommander: "Not a card at all" });
    expect(await badPartner.json()).toEqual({ error: 'No card called "Not a card at all". Pick one from the suggestions.', field: "partnerCommander" });

    const twice = await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "Tymna the Weaver", partnerCommander: "tymna the weaver" });
    expect(((await twice.json()) as { field: string }).field).toBe("partnerCommander");

    const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM decks").first<{ n: number }>())!;
    expect(n).toBe(0);
  });

  it("saves as typed, unchecked, when Scryfall is down, and checks again later", async () => {
    const { podId, playerId } = await setup();
    scryfall.down = true;
    const res = await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "lathril, blade of the elves" });
    expect(res.status).toBe(201);
    const { deck } = (await res.json()) as { deck: Deck };
    expect(deck).toMatchObject({ commander: "lathril, blade of the elves", colorIdentity: null, commanderStatus: null });

    // Tried a moment ago, so not again yet.
    scryfall.down = false;
    scryfall.calls.length = 0;
    await checkUncheckedDecks(env.DB, [deck.id]);
    expect(scryfall.calls).toEqual([]);

    await env.DB.prepare("UPDATE decks SET commander_checked_at = datetime('now', '-7 hours')").run();
    await checkUncheckedDecks(env.DB, [deck.id]);
    const after = (await (await call(`/pods/${podId}/decks/${deck.id}`)).json()) as { deck: Deck };
    expect(after.deck).toMatchObject({ commander: "Lathril, Blade of the Elves", colorIdentity: "BG", commanderStatus: "ok" });
  });

  it("doesn't look up unchanged commanders again on edit", async () => {
    const { podId, playerId } = await setup();
    const { deck } = (await (await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "Lathril, Blade of the Elves" })).json()) as { deck: Deck };
    scryfall.calls.length = 0;
    scryfall.down = true;
    const res = await saveDeck(podId, { ownerId: playerId, name: "Elf tribal", commander: "Lathril, Blade of the Elves" }, deck.id);
    expect(((await res.json()) as { deck: Deck }).deck).toMatchObject({ name: "Elf tribal", colorIdentity: "BG", commanderStatus: "ok" });
    expect(scryfall.calls).toEqual([]);
  });
});

describe("older decks", () => {
  it("are checked when loaded: matches get colors, the rest are marked to fix", async () => {
    const { podId, playerId } = await setup();
    const good = await addDeck(playerId, "Elves", "lathril, blade of the elves");
    const typo = await addDeck(playerId, "Typo", "Lathrill");
    const offline = await addDeck(playerId, "Mystery", "C"); // the fake can't answer for it

    await checkUncheckedDecks(env.DB, [good, typo, offline]);
    const { decks } = (await (await call("/me/decks")).json()) as { decks: Deck[] };
    const by = Object.fromEntries(decks.map((d) => [d.name, d]));
    expect(by.Elves).toMatchObject({ commander: "Lathril, Blade of the Elves", colorIdentity: "BG", commanderStatus: "ok" });
    expect(by.Typo).toMatchObject({ commander: "Lathrill", colorIdentity: null, commanderStatus: "not_found" });
    expect(by.Mystery).toMatchObject({ colorIdentity: null, commanderStatus: null });

    // A deck marked to fix must get a real commander on its next save.
    const res = await saveDeck(podId, { ownerId: playerId, name: "Typo", commander: "Lathrill" }, typo);
    expect(res.status).toBe(400);
    const fixed = await saveDeck(podId, { ownerId: playerId, name: "Typo", commander: "Lathril, Blade of the Elves" }, typo);
    expect(((await fixed.json()) as { deck: Deck }).deck.commanderStatus).toBe("ok");
  });

  it("are checked in the background after the deck list loads", async () => {
    const { podId, playerId } = await setup();
    const id = await addDeck(playerId, "Elves", "lathril, blade of the elves");
    const first = (await (await call(`/pods/${podId}/decks`)).json()) as { decks: Deck[] };
    expect(first.decks[0]!.commanderStatus).toBe(null); // answered before the lookup
    let status: string | null = null;
    for (let i = 0; i < 50 && status === null; i++) {
      await new Promise((r) => setTimeout(r, 20));
      status = (await env.DB.prepare("SELECT commander_status AS s FROM decks WHERE id = ?").bind(id).first<{ s: string | null }>())!.s;
    }
    expect(status).toBe("ok");
  });

  it("only checks decks in the list it was given, ten at a time", async () => {
    const { playerId } = await setup();
    const ids = [];
    for (let i = 0; i < 12; i++) ids.push(await addDeck(playerId, `Deck ${i}`, "Lathril, Blade of the Elves"));
    await addDeck(playerId, "Not asked", "Lathril, Blade of the Elves");
    await checkUncheckedDecks(env.DB, ids);
    const { results } = await env.DB.prepare("SELECT name FROM decks WHERE commander_status = 'ok'").all<{ name: string }>();
    expect(results.length).toBe(10);
    expect(results.some((r) => r.name === "Not asked")).toBe(false);
  });

  it("the database refuses colors without a checked commander", async () => {
    const { userId } = await setup();
    await expect(
      env.DB.prepare("INSERT INTO decks (owner_user_id, name, commander, color_identity) VALUES (?, 'X', 'Y', 'G')").bind(userId).run(),
    ).rejects.toThrow(/checked commander/);
    await expect(
      env.DB.prepare("INSERT INTO decks (owner_user_id, name, commander, color_identity, commander_status) VALUES (?, 'X', 'Y', 'GX', 'ok')").bind(userId).run(),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("games", () => {
  it("show each seat's deck colors", async () => {
    const { podId, playerId } = await setup();
    const bea = await addPlayer("Bea", podId);
    const mine = (await (await saveDeck(podId, { ownerId: playerId, name: "Elves", commander: "Lathril, Blade of the Elves" })).json()) as { deck: Deck };
    const hers = await addDeck(bea, "Zombies", "C");
    const res = await call(`/pods/${podId}/games`, {
      method: "POST",
      json: { playedOn: "2026-12-20", seats: [{ playerId, deckId: mine.deck.id }, { playerId: bea, deckId: hers }] },
    });
    const { game } = (await res.json()) as { game: Game };
    expect(game.seats.map((s) => s.colorIdentity)).toEqual(["BG", null]);
  });
});


describe("the Scryfall address", () => {
  it("can only be changed in development", async () => {
    const { configureScryfall } = await import("../worker/scryfall");
    const { suggestCommanders } = await import("../worker/scryfall");
    configureScryfall({ ENVIRONMENT: "production", SCRYFALL_API_URL: "https://evil.example" });
    await suggestCommanders("tymna", false);
    expect(scryfall.calls.some((c) => c.includes("tymna"))).toBe(true); // still went to api.scryfall.com
    configureScryfall({ ENVIRONMENT: "development" });
  });
});
