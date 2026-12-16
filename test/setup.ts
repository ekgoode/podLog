import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

// Runs before each test file. Already-applied migrations are skipped.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Every test starts with empty tables.
beforeEach(async () => {
  await env.DB.batch([
    // Deleting games cascades to game_players.
    env.DB.prepare("DELETE FROM games"),
    env.DB.prepare("DELETE FROM decks"),
    env.DB.prepare("DELETE FROM players"),
  ]);
});
