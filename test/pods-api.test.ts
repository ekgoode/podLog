import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { ApiError, CreatedInvite, Deck, Game, Invite, InvitePreview, Member, MeResponse, Player, PodSummary } from "../shared/types";
import { sha256Hex } from "../worker/tokens";
import { addPlayer, addPod } from "./helpers";

type Init = { method?: string; json?: unknown };

/** Calls the API as the given email (the dev sign-in stand-in). */
function as(email: string | null) {
  return (path: string, init: Init = {}) => {
    const headers = new Headers();
    if (email) headers.set("x-podlog-dev-user", email);
    if (init.json !== undefined) headers.set("content-type", "application/json");
    return exports.default.fetch(
      new Request(`https://podlog.test/api${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.json === undefined ? undefined : JSON.stringify(init.json),
      }),
    );
  };
}

const alex = as("alex@example.com");
const bea = as("bea@example.com");
const sam = as("sam@example.com");

async function body<T>(res: Response, status = 200): Promise<T> {
  const data = (await res.json()) as T;
  expect(res.status, JSON.stringify(data)).toBe(status);
  return data;
}

async function newPod(call = alex, name = "Friday night"): Promise<PodSummary> {
  return (await body<{ pod: PodSummary }>(await call("/pods", { method: "POST", json: { name } }), 201)).pod;
}

async function invite(podId: number, role: "editor" | "member" = "member", extra: Record<string, unknown> = {}) {
  return (
    await body<{ invite: CreatedInvite }>(
      await alex(`/pods/${podId}/invites`, { method: "POST", json: { role, ...extra } }),
      201,
    )
  ).invite;
}

/** Alex's pod with Bea in it as `role`. */
async function podWith(role: "editor" | "member") {
  const pod = await newPod();
  const { token } = await invite(pod.id, role);
  await body(await bea(`/invites/${token}/accept`, { method: "POST" }));
  return pod;
}

describe("accounts", () => {
  it("need sign-in", async () => {
    const res = await as(null)("/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Sign in to use podlog" });
  });

  it("are created on first sign-in, and can change their name", async () => {
    const me = await body<MeResponse>(await as("jo.smith@example.com")("/me"));
    expect(me.user).toEqual({ id: expect.any(Number), email: "jo.smith@example.com", displayName: "Jo Smith" });
    expect(me.pods).toEqual([]);

    const again = await body<MeResponse>(await as("JO.SMITH@example.com")("/me"));
    expect(again.user.id).toBe(me.user.id);

    const renamed = await body<MeResponse>(await as("jo.smith@example.com")("/me", { method: "PUT", json: { displayName: " Jo " } }));
    expect(renamed.user.displayName).toBe("Jo");
    const blank = await as("jo.smith@example.com")("/me", { method: "PUT", json: { displayName: " " } });
    expect(await body<ApiError>(blank, 400)).toEqual({ error: "Your name is required", field: "displayName" });
  });
});

describe("pods", () => {
  it("make you the owner and first player", async () => {
    const pod = await newPod();
    expect(pod).toEqual({
      id: expect.any(Number),
      name: "Friday night",
      role: "owner",
      playerId: expect.any(Number),
      playerName: "Alex",
      memberCount: 1,
    });
    const me = await body<MeResponse>(await alex("/me"));
    expect(me.pods).toEqual([pod]);
  });

  it("are invisible to people who aren't in them", async () => {
    const pod = await newPod();
    for (const path of [`/pods/${pod.id}`, `/pods/${pod.id}/players`, `/pods/${pod.id}/decks`, `/pods/${pod.id}/members`]) {
      expect((await bea(path)).status, path).toBe(404);
    }
    expect((await bea(`/pods/${pod.id}`, { method: "PUT", json: { name: "Mine now" } })).status).toBe(404);
  });

  it("can only be renamed by the owner", async () => {
    const pod = await podWith("editor");
    expect((await bea(`/pods/${pod.id}`, { method: "PUT", json: { name: "Nope" } })).status).toBe(403);
    const renamed = await body<{ pod: PodSummary }>(await alex(`/pods/${pod.id}`, { method: "PUT", json: { name: "Tuesdays" } }));
    expect(renamed.pod.name).toBe("Tuesdays");
  });
});

describe("invites", () => {
  it("let someone see the pod and join it with the invite's role", async () => {
    const pod = await newPod();
    const created = await invite(pod.id, "editor");
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({ role: "editor", uses: 0, maxUses: null, state: "active", createdBy: "Alex" });

    const preview = await body<{ invite: InvitePreview }>(await bea(`/invites/${created.token}`));
    expect(preview.invite).toEqual({ podId: pod.id, podName: "Friday night", role: "editor", invitedBy: "Alex", yourRole: null });

    expect(await body(await bea(`/invites/${created.token}/accept`, { method: "POST" }))).toEqual({ podId: pod.id, role: "editor" });
    // Accepting again just takes you there, without using the link up.
    expect(await body(await bea(`/invites/${created.token}/accept`, { method: "POST" }))).toEqual({ podId: pod.id, role: "editor" });

    const me = await body<MeResponse>(await bea("/me"));
    expect(me.pods.map((p) => [p.name, p.role, p.playerId])).toEqual([["Friday night", "editor", null]]);

    const { invites } = await body<{ invites: Invite[] }>(await alex(`/pods/${pod.id}/invites`));
    expect(invites[0]!.uses).toBe(1);
    expect(JSON.stringify(invites)).not.toContain(created.token);
  });

  it("stop working when used up, cancelled or expired", async () => {
    const pod = await newPod();
    const once = await invite(pod.id, "member", { maxUses: 1 });
    await body(await bea(`/invites/${once.token}/accept`, { method: "POST" }));
    expect((await sam(`/invites/${once.token}/accept`, { method: "POST" })).status).toBe(404);

    const cancelled = await invite(pod.id);
    expect((await alex(`/pods/${pod.id}/invites/${cancelled.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await sam(`/invites/${cancelled.token}`)).status).toBe(404);

    const expired = await invite(pod.id);
    await env.DB.prepare("UPDATE pod_invites SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").bind(expired.id).run();
    expect((await sam(`/invites/${expired.token}/accept`, { method: "POST" })).status).toBe(404);

    const { invites } = await body<{ invites: Invite[] }>(await alex(`/pods/${pod.id}/invites`));
    expect(invites.map((i) => i.state).sort()).toEqual(["expired", "revoked", "used_up"]);

    // Bea is a member, so the used-up link still takes her to the pod.
    expect((await bea(`/invites/${once.token}`)).status).toBe(200);
  });

  it("reject made-up tokens", async () => {
    expect((await bea("/invites/nope")).status).toBe(404);
    expect((await bea(`/invites/${"A".repeat(43)}/accept`, { method: "POST" })).status).toBe(404);
    expect((await bea("/invites/%E0%A4%A")).status).toBe(404);
  });

  it("can only be managed by the owner, and can't make owners", async () => {
    const pod = await podWith("editor");
    expect((await bea(`/pods/${pod.id}/invites`)).status).toBe(403);
    expect((await bea(`/pods/${pod.id}/invites`, { method: "POST", json: { role: "member" } })).status).toBe(403);
    const owner = await alex(`/pods/${pod.id}/invites`, { method: "POST", json: { role: "owner" } });
    expect((await body<ApiError>(owner, 400)).field).toBe("role");
    const long = await alex(`/pods/${pod.id}/invites`, { method: "POST", json: { role: "member", days: 31 } });
    expect((await body<ApiError>(long, 400)).field).toBe("days");
  });
});

describe("members", () => {
  it("are listed for everyone, with emails only for the owner", async () => {
    const pod = await podWith("member");
    const forOwner = await body<{ members: Member[] }>(await alex(`/pods/${pod.id}/members`));
    expect(forOwner.members.map((m) => [m.displayName, m.role, m.email])).toEqual([
      ["Alex", "owner", "alex@example.com"],
      ["Bea", "member", "bea@example.com"],
    ]);
    const forBea = await body<{ members: Member[] }>(await bea(`/pods/${pod.id}/members`));
    expect(forBea.members.map((m) => m.email)).toEqual([undefined, "bea@example.com"]);
  });

  it("have roles set by the owner, who stays owner", async () => {
    const pod = await podWith("member");
    const me = await body<MeResponse>(await bea("/me"));
    const beaId = me.user.id;
    const alexId = (await body<MeResponse>(await alex("/me"))).user.id;

    expect((await bea(`/pods/${pod.id}/members/${beaId}`, { method: "PUT", json: { role: "editor" } })).status).toBe(403);
    await body(await alex(`/pods/${pod.id}/members/${beaId}`, { method: "PUT", json: { role: "editor" } }));
    expect((await body<MeResponse>(await bea("/me"))).pods[0]!.role).toBe("editor");

    expect((await alex(`/pods/${pod.id}/members/${alexId}`, { method: "PUT", json: { role: "member" } })).status).toBe(400);
    expect((await alex(`/pods/${pod.id}/members/${alexId}`, { method: "DELETE" })).status).toBe(400);
    expect((await bea(`/pods/${pod.id}/members/${alexId}`, { method: "DELETE" })).status).toBe(403);
  });

  it("can leave, or be removed by the owner, keeping their player on the roster", async () => {
    const pod = await podWith("member");
    const beaPlayer = await body<{ player: Player }>(
      await bea(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Bea", me: true } }),
      201,
    );
    const beaId = beaPlayer.player.userId!;
    expect((await bea(`/pods/${pod.id}/members/${beaId}`, { method: "DELETE" })).status).toBe(204);
    expect((await bea(`/pods/${pod.id}`)).status).toBe(404);

    const { player } = await body<{ player: Player }>(await alex(`/pods/${pod.id}/players/${beaPlayer.player.id}`));
    expect(player).toMatchObject({ name: "Bea", userId: null, linkedName: null });
  });
});

describe("what members can do", () => {
  it("add or link themselves, once", async () => {
    const pod = await podWith("member");
    expect((await bea(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Sam" } })).status).toBe(403);

    const existing = await body<{ player: Player }>(await alex(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Bea" } }), 201);
    const linked = await body<{ player: Player }>(await bea(`/pods/${pod.id}/players/${existing.player.id}/link`, { method: "POST" }));
    expect(linked.player).toMatchObject({ name: "Bea", linkedName: "Bea" });

    // Alex's player is already linked to Alex; and Bea already has one.
    expect((await bea(`/pods/${pod.id}/players/${pod.playerId}/link`, { method: "POST" })).status).toBe(409);
    expect((await bea(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Bea 2", me: true } })).status).toBe(409);

    const me = await body<MeResponse>(await bea("/me"));
    expect(me.pods[0]).toMatchObject({ playerId: existing.player.id, playerName: "Bea" });

    // Members can rename themselves but not others, and can't unlink others.
    await body(await bea(`/pods/${pod.id}/players/${existing.player.id}`, { method: "PUT", json: { name: "Bea B" } }));
    expect((await bea(`/pods/${pod.id}/players/${pod.playerId}`, { method: "PUT", json: { name: "Al" } })).status).toBe(403);
    expect((await bea(`/pods/${pod.id}/players/${pod.playerId}/link`, { method: "DELETE" })).status).toBe(403);
    expect((await bea(`/pods/${pod.id}/players/${pod.playerId}`, { method: "DELETE" })).status).toBe(403);
    await body(await bea(`/pods/${pod.id}/players/${existing.player.id}/link`, { method: "DELETE" }));
  });

  it("manage their own decks from Me, and not anyone else's", async () => {
    const pod = await podWith("member");
    const deck = { name: "Elves", commander: "Lathril" };
    const mine = (await body<{ deck: Deck }>(await bea("/me/decks", { method: "POST", json: deck }), 201)).deck;
    expect(mine).toMatchObject({ name: "Elves", ownerName: "Bea", playerId: null });

    // It's in the pod for everyone to see, under Bea's name, once she's on the roster.
    let list = (await body<{ decks: Deck[] }>(await alex(`/pods/${pod.id}/decks`))).decks;
    expect(list.find((d) => d.id === mine.id)).toMatchObject({ ownerName: "Bea", playerId: null });
    const player = (await body<{ player: Player }>(await bea(`/pods/${pod.id}/players`, { method: "POST", json: { name: "B", me: true } }), 201)).player;
    list = (await body<{ decks: Deck[] }>(await alex(`/pods/${pod.id}/decks?playerId=${player.id}`))).decks;
    expect(list.map((d) => [d.name, d.ownerName])).toEqual([["Elves", "B"]]);
    expect((await body<{ player: Player }>(await alex(`/pods/${pod.id}/players/${player.id}`))).player.deckCount).toBe(1);

    // Not through the pod, not even by the pod's owner.
    const viaPod = await alex(`/pods/${pod.id}/decks/${mine.id}`, { method: "PUT", json: { ...deck, playerId: player.id } });
    expect((await body<ApiError>(viaPod, 403)).error).toBe("Only B can edit their decks");
    expect((await bea(`/pods/${pod.id}/decks/${mine.id}`, { method: "DELETE" })).status).toBe(403);

    // Members can't add decks for players without an account, or touch other people's.
    const sam = (await body<{ player: Player }>(await alex(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Sam" } }), 201)).player;
    expect((await bea(`/pods/${pod.id}/decks`, { method: "POST", json: { ...deck, playerId: sam.id } })).status).toBe(403);
    const alexDeck = (await body<{ deck: Deck }>(await alex("/me/decks", { method: "POST", json: deck }), 201)).deck;
    expect((await bea(`/me/decks/${alexDeck.id}`)).status).toBe(404);
    expect((await bea(`/me/decks/${alexDeck.id}`, { method: "DELETE" })).status).toBe(404);

    await body(await bea(`/me/decks/${mine.id}`, { method: "PUT", json: { ...deck, name: "Elfball" } }));
    expect((await bea(`/me/decks/${mine.id}`, { method: "DELETE" })).status).toBe(204);
  });
});

describe("what editors can do", () => {
  it("manage the roster, and decks for players without an account", async () => {
    const pod = await podWith("editor");
    const make = async (name: string) =>
      (await body<{ player: Player }>(await bea(`/pods/${pod.id}/players`, { method: "POST", json: { name } }), 201)).player;
    const sam = await make("Sam");
    const dan = await make("Dan");
    const dragons = { name: "Dragons", commander: "The Ur-Dragon" };
    const deck = (await body<{ deck: Deck }>(await bea(`/pods/${pod.id}/decks`, { method: "POST", json: { ...dragons, playerId: sam.id } }), 201)).deck;
    expect(deck).toMatchObject({ ownerUserId: null, playerId: sam.id, ownerName: "Sam" });
    await body(await bea(`/pods/${pod.id}/decks/${deck.id}`, { method: "PUT", json: { ...dragons, playerId: dan.id } }));

    // Alex has an account, so his decks are his to add.
    const toAlex = await bea(`/pods/${pod.id}/decks/${deck.id}`, { method: "PUT", json: { ...dragons, playerId: pod.playerId } });
    expect(await body<ApiError>(toAlex, 400)).toEqual({ error: "Alex has an account, so they add their own decks from Me", field: "playerId" });
    expect((await bea(`/pods/${pod.id}/decks`, { method: "POST", json: { ...dragons, playerId: pod.playerId } })).status).toBe(400);

    expect((await bea(`/pods/${pod.id}/decks/${deck.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await bea(`/pods/${pod.id}/players/${sam.id}`, { method: "DELETE" })).status).toBe(204);
  });
});

describe("pods are kept apart", () => {
  it("even for editors of another pod", async () => {
    const mine = await podWith("editor");
    const theirs = await newPod(sam, "Sam's pod");
    const samsPlayer = theirs.playerId!;

    expect((await bea(`/pods/${mine.id}/players/${samsPlayer}`)).status).toBe(404);
    expect((await bea(`/pods/${mine.id}/players/${samsPlayer}`, { method: "PUT", json: { name: "Hacked" } })).status).toBe(404);
    expect((await bea(`/pods/${mine.id}/players/${samsPlayer}/link`, { method: "POST" })).status).toBe(404);
    const deck = await bea(`/pods/${mine.id}/decks`, { method: "POST", json: { name: "Sneaky", commander: "X", playerId: samsPlayer } });
    expect((await body<ApiError>(deck, 400)).field).toBe("playerId");

    // Sam isn't in Bea's pod, so Sam's decks aren't either.
    const samsDeck = (await body<{ deck: Deck }>(await sam("/me/decks", { method: "POST", json: { name: "Mine", commander: "Y" } }), 201)).deck;
    expect((await bea(`/pods/${mine.id}/decks/${samsDeck.id}`)).status).toBe(404);
    expect((await bea(`/pods/${mine.id}/decks/${samsDeck.id}`, { method: "DELETE" })).status).toBe(404);
    const list = await body<{ decks: Deck[] }>(await bea(`/pods/${mine.id}/decks`));
    expect(list.decks.some((d) => d.id === samsDeck.id)).toBe(false);
    const game = await bea(`/pods/${mine.id}/games`, {
      method: "POST",
      json: { playedOn: "2026-12-20", seats: [{ playerId: mine.playerId, deckId: samsDeck.id }, { playerId: mine.playerId, deckId: samsDeck.id }] },
    });
    expect(game.status).toBe(400);
  });
});

describe("claiming a pod with no owner", () => {
  async function unownedPod(code: string) {
    const podId = await addPod("Our pod");
    await addPlayer("Alex", podId);
    await env.DB.prepare("INSERT INTO pod_claim_codes (pod_id, code_hash, expires_at) VALUES (?, ?, '2099-01-01T00:00:00.000Z')")
      .bind(podId, await sha256Hex(code))
      .run();
    return podId;
  }

  it("works once, with the code from the build log", async () => {
    const podId = await unownedPod("ABCD2345EFGH6789");
    const wrong = await bea("/claim", { method: "POST", json: { code: "ABCD-2345-EFGH-0000" } });
    expect((await body<ApiError>(wrong, 400)).field).toBe("code");

    const claimed = await body<{ pod: PodSummary }>(await bea("/claim", { method: "POST", json: { code: " abcd-2345-efgh-6789 " } }));
    expect(claimed.pod).toMatchObject({ id: podId, name: "Our pod", role: "owner", playerId: null });

    expect((await sam("/claim", { method: "POST", json: { code: "ABCD-2345-EFGH-6789" } })).status).toBe(400);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM pod_claim_codes").first<{ n: number }>();
    expect(left!.n).toBe(0);
  });

  it("doesn't work on expired codes", async () => {
    const podId = await unownedPod("EXPIRED234567890");
    await env.DB.prepare("UPDATE pod_claim_codes SET expires_at = '2020-01-01T00:00:00.000Z' WHERE pod_id = ?").bind(podId).run();
    expect((await bea("/claim", { method: "POST", json: { code: "EXPIRED234567890" } })).status).toBe(400);
  });
});

describe("your decks", () => {
  it("are yours in every pod you're in, and nobody else's", async () => {
    const a = await newPod(alex, "A pod");
    const b = await newPod(alex, "B pod");
    const elves = (await body<{ deck: Deck }>(await alex("/me/decks", { method: "POST", json: { name: "Elves", commander: "X" } }), 201)).deck;
    for (const pod of [a, b]) {
      const decks = (await body<{ decks: Deck[] }>(await alex(`/pods/${pod.id}/decks?playerId=${pod.playerId}`))).decks;
      expect(decks.map((d) => d.id)).toEqual([elves.id]);
    }
    expect((await body<{ decks: Deck[] }>(await alex("/me/decks"))).decks.map((d) => d.name)).toEqual(["Elves"]);
    expect((await body<{ decks: Deck[] }>(await bea("/me/decks"))).decks).toEqual([]);
    const dupe = await alex("/me/decks", { method: "POST", json: { name: "Elves", commander: "Y" } });
    expect(await body<ApiError>(dupe, 409)).toEqual({ error: "You already have a deck called Elves", field: "name" });
  });

  it("move to your account when you link to a player who had decks", async () => {
    const pod = await podWith("member");
    const player = (await body<{ player: Player }>(await alex(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Bea" } }), 201)).player;
    const add = (name: string) =>
      alex(`/pods/${pod.id}/decks`, { method: "POST", json: { playerId: player.id, name, commander: "X" } });
    await body(await add("Zombies"), 201);
    await body(await add("Elves"), 201);
    await body(await bea("/me/decks", { method: "POST", json: { name: "Elves", commander: "Y" } }), 201);

    await body(await bea(`/pods/${pod.id}/players/${player.id}/link`, { method: "POST" }));
    const mine = (await body<{ decks: Deck[] }>(await bea("/me/decks"))).decks.map((d) => d.name);
    expect(mine).toEqual(["Elves", "Elves (Friday night)", "Zombies"]);

    // Unlinking (or leaving) keeps them yours.
    await body(await bea(`/pods/${pod.id}/players/${player.id}/link`, { method: "DELETE" }));
    expect((await body<{ decks: Deck[] }>(await bea("/me/decks"))).decks.length).toBe(3);
  });

  it("stay in old games after their owner leaves the pod, which stay editable", async () => {
    const pod = await podWith("member");
    const bp = (await body<{ player: Player }>(await bea(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Bea", me: true } }), 201)).player;
    const hers = (await body<{ deck: Deck }>(await bea("/me/decks", { method: "POST", json: { name: "Zombies", commander: "X" } }), 201)).deck;
    const his = (await body<{ deck: Deck }>(await alex("/me/decks", { method: "POST", json: { name: "Elves", commander: "X" } }), 201)).deck;
    const seats = [{ playerId: pod.playerId, deckId: his.id }, { playerId: bp.id, deckId: hers.id }];
    const { game } = await body<{ game: Game }>(await alex(`/pods/${pod.id}/games`, { method: "POST", json: { playedOn: "2026-12-20", seats } }), 201);
    expect(game.seats.map((s) => [s.deckName, s.deckOwnerName, s.deckBorrowed])).toEqual([["Elves", "Alex", false], ["Zombies", "Bea", false]]);

    expect((await bea(`/pods/${pod.id}/members/${bp.userId}`, { method: "DELETE" })).status).toBe(204);
    expect((await body<{ decks: Deck[] }>(await alex(`/pods/${pod.id}/decks`))).decks.map((d) => d.name)).toEqual(["Elves"]);
    expect((await body<{ deck: Deck }>(await alex(`/pods/${pod.id}/decks/${hers.id}`))).deck.name).toBe("Zombies");
    const edited = await alex(`/pods/${pod.id}/games/${game.id}`, { method: "PUT", json: { playedOn: "2026-12-21", seats } });
    expect((await body<{ game: Game }>(edited)).game.playedOn).toBe("2026-12-21");

    // But it can't be picked for a new game.
    const fresh = await alex(`/pods/${pod.id}/games`, { method: "POST", json: { playedOn: "2026-12-22", seats } });
    expect((await body<ApiError>(fresh, 400)).error).toBe("One of those decks can't be played in this pod");
  });
});

describe("deleting a pod", () => {
  it("deletes everything in it but keeps members' own decks, and is owner only", async () => {
    const owner = as("owner@example.com");
    const member = as("member@example.com");
    const read = async <T>(res: Response, status = 200) => {
      const data = (await res.json().catch(() => null)) as T;
      expect(res.status, JSON.stringify(data)).toBe(status);
      return data;
    };
    const { pod } = await read<{ pod: { id: number } }>(await owner("/pods", { method: "POST", json: { name: "Doomed" } }), 201);
    const { pod: other } = await read<{ pod: { id: number } }>(await owner("/pods", { method: "POST", json: { name: "Kept" } }), 201);
    await member("/me");
    const memberId = (await env.DB.prepare("SELECT id FROM users WHERE email = 'member@example.com'").first<{ id: number }>())!.id;
    await env.DB.prepare("INSERT INTO pod_members (pod_id, user_id, role) VALUES (?, ?, 'editor')").bind(pod.id, memberId).run();

    const me = (await read<{ players: Player[] }>(await owner(`/pods/${pod.id}/players`))).players[0]!;
    const sam = (await read<{ player: Player }>(await owner(`/pods/${pod.id}/players`, { method: "POST", json: { name: "Sam" } }), 201)).player;
    const mine = (await read<{ deck: Deck }>(await owner("/me/decks", { method: "POST", json: { name: "Elves", commander: "Lathril, Blade of the Elves" } }), 201)).deck;
    const sams = (await read<{ deck: Deck }>(await owner(`/pods/${pod.id}/decks`, { method: "POST", json: { playerId: sam.id, name: "Goblins", commander: "Wilhelt, the Rotcleaver" } }), 201)).deck;
    await read(
      await owner(`/pods/${pod.id}/games`, {
        method: "POST",
        json: {
          playedOn: "2026-12-20",
          seats: [
            { playerId: me.id, deckId: mine.id },
            { playerId: sam.id, deckId: sams.id, knockedOutTurn: 4, knockedOutById: me.id },
          ],
          result: "win",
          winnerId: me.id,
        },
      }),
      201,
    );

    // An editor can't delete the pod.
    expect((await member(`/pods/${pod.id}`, { method: "DELETE" })).status).toBe(403);

    expect((await owner(`/pods/${pod.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await owner(`/pods/${pod.id}`)).status).toBe(404);
    const count = (sql: string) => env.DB.prepare(sql).bind(pod.id).first("n");
    expect(await count("SELECT COUNT(*) AS n FROM games WHERE pod_id = ?")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM players WHERE pod_id = ?")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM pod_members WHERE pod_id = ?")).toBe(0);
    // Your own deck stays; Sam's pod deck is gone.
    const left = (await read<{ decks: Deck[] }>(await owner("/me/decks"))).decks.map((d) => d.name);
    expect(left).toEqual(["Elves"]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM decks WHERE id = ?").bind(sams.id).first("n")).toBe(0);
    // Other pods aren't touched.
    expect((await owner(`/pods/${other.id}`)).status).toBe(200);
  });
});
