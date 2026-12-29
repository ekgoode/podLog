import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { addDeck, addGame, addMember, addPlayer, addPod, addUser, seat } from "./helpers";

const db = () => env.DB;

describe("users", () => {
  it("have one account per email, ignoring case", async () => {
    await addUser("alex@example.com");
    await expect(addUser("ALEX@example.com")).rejects.toThrow(/UNIQUE/);
  });
});

describe("pods and members", () => {
  it("have at most one owner, who can't be removed or demoted", async () => {
    const alex = await addUser("alex@example.com");
    const bea = await addUser("bea@example.com");
    const pod = await addPod("Friday night", alex);
    await expect(addMember(pod, bea, "owner")).rejects.toThrow(/UNIQUE/);
    await addMember(pod, bea, "editor");
    await expect(db().prepare("DELETE FROM pod_members WHERE user_id = ?").bind(alex).run()).rejects.toThrow(/owner can't be removed/);
    await expect(db().prepare("UPDATE pod_members SET role = 'member' WHERE user_id = ?").bind(alex).run()).rejects.toThrow(/owner can't be demoted/);
    await db().prepare("UPDATE pod_members SET role = 'member' WHERE user_id = ?").bind(bea).run();
    await db().prepare("DELETE FROM pod_members WHERE user_id = ?").bind(bea).run();
  });

  it("can be deleted with their members and invites", async () => {
    const alex = await addUser("alex@example.com");
    const pod = await addPod("Gone", alex);
    await db()
      .prepare("INSERT INTO pod_invites (pod_id, token_hash, role, expires_at) VALUES (?, ?, 'member', '2099-01-01')")
      .bind(pod, "a".repeat(64))
      .run();
    await db().prepare("DELETE FROM pods WHERE id = ?").bind(pod).run();
    const left = await db().prepare("SELECT (SELECT COUNT(*) FROM pod_members) + (SELECT COUNT(*) FROM pod_invites) AS n").first<{ n: number }>();
    expect(left!.n).toBe(0);
  });
});

describe("invites", () => {
  it("only grant editor or member, and can't be overused", async () => {
    const pod = await addPod();
    const insert = (role: string, hash: string, maxUses: number | null, uses = 0) =>
      db()
        .prepare("INSERT INTO pod_invites (pod_id, token_hash, role, expires_at, max_uses, uses) VALUES (?, ?, ?, '2099-01-01', ?, ?)")
        .bind(pod, hash, role, maxUses, uses)
        .run();
    await expect(insert("owner", "b".repeat(64), null)).rejects.toThrow(/CHECK/);
    await expect(insert("member", "c".repeat(64), 1, 2)).rejects.toThrow(/CHECK/);
    await expect(insert("member", "short", null)).rejects.toThrow(/CHECK/);
    await insert("editor", "d".repeat(64), 1);
    await expect(insert("member", "d".repeat(64), null)).rejects.toThrow(/UNIQUE/);
  });
});

describe("players in pods", () => {
  it("have names that are unique per pod, not across pods", async () => {
    const a = await addPod("A");
    const b = await addPod("B");
    await addPlayer("Alex", a);
    await addPlayer("Alex", b);
    await expect(addPlayer("alex", a)).rejects.toThrow(/UNIQUE/);
  });

  it("can only be linked to a member of the pod, once per pod", async () => {
    const alex = await addUser("alex@example.com");
    const pod = await addPod("A", alex);
    const other = await addPod("B");
    const p1 = await addPlayer("Alex", pod);
    const p2 = await addPlayer("Alex again", pod);
    const p3 = await addPlayer("Alex elsewhere", other);
    await db().prepare("UPDATE players SET user_id = ? WHERE id = ?").bind(alex, p1).run();
    await expect(db().prepare("UPDATE players SET user_id = ? WHERE id = ?").bind(alex, p2).run()).rejects.toThrow(/UNIQUE/);
    await expect(db().prepare("UPDATE players SET user_id = ? WHERE id = ?").bind(alex, p3).run()).rejects.toThrow(/isn't a member/);
  });

  it("are unlinked when their account leaves the pod", async () => {
    const alex = await addUser("alex@example.com");
    const bea = await addUser("bea@example.com");
    const pod = await addPod("A", alex);
    await addMember(pod, bea, "member");
    const player = await addPlayer("Bea", pod);
    await db().prepare("UPDATE players SET user_id = ? WHERE id = ?").bind(bea, player).run();
    await db().prepare("DELETE FROM pod_members WHERE pod_id = ? AND user_id = ?").bind(pod, bea).run();
    const row = await db().prepare("SELECT user_id FROM players WHERE id = ?").bind(player).first<{ user_id: number | null }>();
    expect(row!.user_id).toBeNull();
  });

  it("can't move to another pod", async () => {
    const a = await addPod("A");
    const b = await addPod("B");
    const player = await addPlayer("Alex", a);
    await expect(db().prepare("UPDATE players SET pod_id = ? WHERE id = ?").bind(b, player).run()).rejects.toThrow(/another pod/);
  });
});

describe("keeping pods apart", () => {
  it("won't seat a player, deck or knock-out from another pod", async () => {
    const a = await addPod("A");
    const b = await addPod("B");
    const alex = await addPlayer("Alex", a);
    const alexDeck = await addDeck(alex);
    const bea = await addPlayer("Bea", b);
    const beaDeck = await addDeck(bea);
    const game = await addGame("2026-12-20", a);

    await expect(seat(game, bea, beaDeck, 1)).rejects.toThrow(/same pod/);
    await expect(seat(game, alex, beaDeck, 1)).rejects.toThrow(/same pod/);
    const row = await seat(game, alex, alexDeck, 1);
    await expect(
      db().prepare("UPDATE game_players SET knocked_out_turn = 3, knocked_out_by_player_id = ? WHERE id = ?").bind(bea, row).run(),
    ).rejects.toThrow(/same pod/);
  });

  it("only lets a deck change owner within its pod", async () => {
    const a = await addPod("A");
    const b = await addPod("B");
    const alex = await addPlayer("Alex", a);
    const sam = await addPlayer("Sam", a);
    const bea = await addPlayer("Bea", b);
    const deck = await addDeck(alex);
    await db().prepare("UPDATE decks SET owner_player_id = ? WHERE id = ?").bind(sam, deck).run();
    await expect(db().prepare("UPDATE decks SET owner_player_id = ? WHERE id = ?").bind(bea, deck).run()).rejects.toThrow(/same pod/);
  });

  it("gives every deck exactly one owner: an account or a player without one", async () => {
    const pod = await addPod("A");
    const user = await addUser("alex@example.com");
    const player = await addPlayer("Sam", pod);
    const both = "INSERT INTO decks (owner_user_id, owner_player_id, name, commander) VALUES (?, ?, 'D', 'C')";
    await expect(db().prepare(both).bind(user, player).run()).rejects.toThrow(/CHECK/);
    await expect(db().prepare(both).bind(null, null).run()).rejects.toThrow(/CHECK/);

    // A linked player's decks belong to the account.
    await addMember(pod, user, "member");
    await db().prepare("UPDATE players SET user_id = ? WHERE id = ?").bind(user, player).run();
    await expect(db().prepare(both).bind(null, player).run()).rejects.toThrow(/has an account/);
  });

  it("doesn't let account decks change hands", async () => {
    const pod = await addPod("A");
    const alex = await addUser("alex@example.com");
    const bea = await addUser("bea@example.com");
    const sam = await addPlayer("Sam", pod);
    const deck = (await db().prepare("INSERT INTO decks (owner_user_id, name, commander) VALUES (?, 'D', 'C') RETURNING id").bind(alex).first<{ id: number }>())!.id;
    const move = "UPDATE decks SET owner_user_id = ?, owner_player_id = ? WHERE id = ?";
    await expect(db().prepare(move).bind(bea, null, deck).run()).rejects.toThrow(/same pod/);
    await expect(db().prepare(move).bind(null, sam, deck).run()).rejects.toThrow(/same pod/);
    const podDeck = await addDeck(sam);
    await expect(db().prepare(move).bind(alex, null, podDeck).run()).rejects.toThrow(/same pod/);
  });

  it("lets account decks be played in any pod (the Worker checks membership)", async () => {
    const a = await addPod("A");
    const user = await addUser("alex@example.com");
    const alex = await addPlayer("Alex", a);
    const deck = (await db().prepare("INSERT INTO decks (owner_user_id, name, commander) VALUES (?, 'D', 'C') RETURNING id").bind(user).first<{ id: number }>())!.id;
    const game = await addGame("2026-12-20", a);
    await seat(game, alex, deck, 1);
  });

  it("keeps games in their pod", async () => {
    const a = await addPod("A");
    const b = await addPod("B");
    const game = await addGame("2026-12-20", a);
    await expect(db().prepare("UPDATE games SET pod_id = ? WHERE id = ?").bind(b, game).run()).rejects.toThrow(/another pod/);
  });
});
