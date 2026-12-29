import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";
import { installFakeScryfall, resetFakeScryfall } from "./fakeScryfall";

// Runs before each test file. Already-applied migrations are skipped.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// The Worker's card lookups go to a fake Scryfall (see fakeScryfall.ts).
installFakeScryfall();

// Every test starts with empty tables.
beforeEach(async () => {
  resetFakeScryfall();
  await env.DB.batch([
    // Deleting games cascades to game_players; deleting pods cascades to
    // members and invites.
    env.DB.prepare("DELETE FROM games"),
    env.DB.prepare("DELETE FROM decks"),
    env.DB.prepare("DELETE FROM players"),
    env.DB.prepare("DELETE FROM pods"), // cascades to members, invites and claim codes
    env.DB.prepare("DELETE FROM users"),
  ]);
});
