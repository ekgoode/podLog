-- Migration number: 0002
-- Accounts and pods.
--
-- * users: one account per sign-in email (from Cloudflare Access).
-- * pods: a group that plays together. Players, decks and games belong to a pod.
-- * pod_members: which accounts are in which pod, and their role
--   (owner, editor or member). Each pod has at most one owner.
-- * pod_invites: invite links. Only a hash of each link's token is stored.
-- * players gain pod_id (names are now unique per pod) and an optional user_id
--   linking the roster entry to the account of the person it is.
-- * games gain pod_id.
--
-- * pod_claim_codes: one-time codes for taking ownership of a pod that has no
--   owner. Only a hash is stored; the deploy prints the code in the build log.
--
-- Existing players and games are moved into a pod named "Our pod" with no
-- owner. Whoever enters its claim code in the app becomes the owner.
--
-- Never edit this file once it has been applied anywhere. Put schema changes
-- in a new migration file instead.

-- Check foreign keys at the end of the migration rather than per statement.
PRAGMA defer_foreign_keys = true;

-- ---------------------------------------------------------------- accounts

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE CHECK (email LIKE '%_@_%'),
  display_name  TEXT    NOT NULL CHECK (length(trim(display_name)) > 0),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE pods (
  id                  INTEGER PRIMARY KEY,
  name                TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  created_by_user_id  INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE pod_members (
  pod_id     INTEGER NOT NULL REFERENCES pods (id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role       TEXT    NOT NULL CHECK (role IN ('owner', 'editor', 'member')),
  joined_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (pod_id, user_id)
) WITHOUT ROWID;

CREATE INDEX pod_members_user_id ON pod_members (user_id);

-- At most one owner per pod.
CREATE UNIQUE INDEX pod_members_one_owner ON pod_members (pod_id) WHERE role = 'owner';

-- The owner can't be removed or demoted. (Deleting the whole pod cascades
-- through here once the pod row is gone, so that is still allowed.)
CREATE TRIGGER pod_members_keep_owner
BEFORE DELETE ON pod_members
WHEN OLD.role = 'owner' AND EXISTS (SELECT 1 FROM pods WHERE id = OLD.pod_id)
BEGIN
  SELECT RAISE(ABORT, 'the pod owner can''t be removed');
END;

CREATE TRIGGER pod_members_owner_stays_owner
BEFORE UPDATE OF role ON pod_members
WHEN OLD.role = 'owner' AND NEW.role <> 'owner'
BEGIN
  SELECT RAISE(ABORT, 'the pod owner can''t be demoted');
END;

CREATE TABLE pod_invites (
  id                  INTEGER PRIMARY KEY,
  pod_id              INTEGER NOT NULL REFERENCES pods (id) ON DELETE CASCADE,
  -- SHA-256 of the token in the invite link, hex encoded.
  token_hash          TEXT    NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  role                TEXT    NOT NULL CHECK (role IN ('editor', 'member')),
  created_by_user_id  INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at          TEXT    NOT NULL,
  -- NULL means the link can be used any number of times until it expires.
  max_uses            INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
  uses                INTEGER NOT NULL DEFAULT 0 CHECK (uses >= 0),
  revoked_at          TEXT,
  CHECK (max_uses IS NULL OR uses <= max_uses)
);

CREATE INDEX pod_invites_pod_id ON pod_invites (pod_id);

CREATE TABLE pod_claim_codes (
  pod_id      INTEGER PRIMARY KEY REFERENCES pods (id) ON DELETE CASCADE,
  -- SHA-256 of the claim code, hex encoded.
  code_hash   TEXT    NOT NULL UNIQUE CHECK (length(code_hash) = 64),
  expires_at  TEXT    NOT NULL
);

-- Existing data needs a pod to live in. It starts with no owner.
INSERT INTO pods (name)
SELECT 'Our pod'
WHERE EXISTS (SELECT 1 FROM players) OR EXISTS (SELECT 1 FROM games);

-- ---------------------------------------------------------------- rebuild the roster and game tables

-- players needs a new unique rule (per pod), and players and games need pod_id.
-- SQLite can't change those in place, and RESTRICT foreign keys stop the old
-- tables being dropped while anything still points at them. So: copy the data
-- aside, drop the old tables children first, recreate them, copy the data back.

CREATE TABLE tmp_players AS SELECT * FROM players;
CREATE TABLE tmp_decks AS SELECT * FROM decks;
CREATE TABLE tmp_games AS SELECT * FROM games;
CREATE TABLE tmp_game_players AS SELECT * FROM game_players;

DROP TABLE game_players;
DROP TABLE decks;
DROP TABLE games;
DROP TABLE players;

CREATE TABLE players (
  id          INTEGER PRIMARY KEY,
  pod_id      INTEGER NOT NULL REFERENCES pods (id) ON DELETE RESTRICT,
  -- The account of the person this roster entry is, if they have linked it.
  user_id     INTEGER REFERENCES users (id) ON DELETE SET NULL,
  name        TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (pod_id, name),
  -- An account is at most one player in each pod.
  UNIQUE (pod_id, user_id)
);

CREATE INDEX players_user_id ON players (user_id);

-- Same as 0001.
CREATE TABLE decks (
  id                 INTEGER PRIMARY KEY,
  owner_id           INTEGER NOT NULL REFERENCES players (id) ON DELETE RESTRICT,
  name               TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  commander          TEXT    NOT NULL CHECK (length(trim(commander)) > 0),
  partner_commander  TEXT    CHECK (partner_commander IS NULL OR length(trim(partner_commander)) > 0),
  source             TEXT    NOT NULL DEFAULT 'manual'
                             CHECK (source IN ('archidekt', 'moxfield', 'manual')),
  url                TEXT    CHECK (url IS NULL OR url LIKE 'https://%' OR url LIKE 'http://%'),
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (source = 'manual' OR url IS NOT NULL),
  UNIQUE (owner_id, name)
);

CREATE INDEX decks_owner_id ON decks (owner_id);

-- As 0001, plus pod_id.
CREATE TABLE games (
  id          INTEGER PRIMARY KEY,
  pod_id      INTEGER NOT NULL REFERENCES pods (id) ON DELETE RESTRICT,
  played_on   TEXT    NOT NULL CHECK (played_on IS date(played_on)),
  turns       INTEGER CHECK (turns IS NULL OR turns > 0),
  status      TEXT    NOT NULL DEFAULT 'in_progress'
                      CHECK (status IN ('in_progress', 'finished')),
  result      TEXT    CHECK (result IS NULL OR result IN ('win', 'draw')),
  win_type    TEXT    CHECK (win_type IS NULL OR length(trim(win_type)) > 0),
  notes       TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((status = 'finished') = (result IS NOT NULL)),
  CHECK (win_type IS NULL OR result IS 'win')
);

CREATE INDEX games_pod_id_played_on ON games (pod_id, played_on);

-- Same as 0001.
CREATE TABLE game_players (
  id                        INTEGER PRIMARY KEY,
  game_id                   INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  player_id                 INTEGER NOT NULL REFERENCES players (id) ON DELETE RESTRICT,
  deck_id                   INTEGER NOT NULL REFERENCES decks (id) ON DELETE RESTRICT,
  seat                      INTEGER NOT NULL CHECK (seat BETWEEN 1 AND 6),
  knocked_out_turn          INTEGER CHECK (knocked_out_turn IS NULL OR knocked_out_turn > 0),
  knocked_out_by_player_id  INTEGER REFERENCES players (id) ON DELETE RESTRICT,
  won                       INTEGER NOT NULL DEFAULT 0 CHECK (won IN (0, 1)),
  UNIQUE (game_id, player_id),
  UNIQUE (game_id, seat),
  CHECK (knocked_out_by_player_id IS NULL OR knocked_out_by_player_id <> player_id),
  CHECK (knocked_out_by_player_id IS NULL OR knocked_out_turn IS NOT NULL),
  CHECK (won = 0 OR knocked_out_turn IS NULL)
);

CREATE INDEX game_players_player_id ON game_players (player_id);
CREATE INDEX game_players_deck_id ON game_players (deck_id);
CREATE UNIQUE INDEX game_players_one_winner ON game_players (game_id) WHERE won = 1;

-- Copy the data back. Everything goes into the one existing pod (if any).
INSERT INTO players (id, pod_id, name, created_at)
SELECT id, (SELECT MIN(id) FROM pods), name, created_at FROM tmp_players;

INSERT INTO decks (id, owner_id, name, commander, partner_commander, source, url, created_at)
SELECT id, owner_id, name, commander, partner_commander, source, url, created_at FROM tmp_decks;

INSERT INTO games (id, pod_id, played_on, turns, status, result, win_type, notes, created_at)
SELECT id, (SELECT MIN(id) FROM pods), played_on, turns, status, result, win_type, notes, created_at FROM tmp_games;

INSERT INTO game_players (id, game_id, player_id, deck_id, seat, knocked_out_turn, knocked_out_by_player_id, won)
SELECT id, game_id, player_id, deck_id, seat, knocked_out_turn, knocked_out_by_player_id, won FROM tmp_game_players;

DROP TABLE tmp_game_players;
DROP TABLE tmp_games;
DROP TABLE tmp_decks;
DROP TABLE tmp_players;

-- The 0001 triggers went with the old tables. Recreate them (created after the
-- copy, so finished games are copied in without tripping them).
CREATE TRIGGER games_finish_needs_two_players
BEFORE UPDATE OF status ON games
WHEN NEW.status = 'finished'
  AND (SELECT COUNT(*) FROM game_players WHERE game_id = NEW.id) < 2
BEGIN
  SELECT RAISE(ABORT, 'a finished game needs at least 2 players');
END;

CREATE TRIGGER games_insert_finished_needs_two_players
BEFORE INSERT ON games
WHEN NEW.status = 'finished'
BEGIN
  SELECT RAISE(ABORT, 'add players before finishing a game: a finished game needs at least 2 players');
END;

CREATE TRIGGER game_players_keep_two_in_finished_game
BEFORE DELETE ON game_players
WHEN (SELECT status FROM games WHERE id = OLD.game_id) = 'finished'
  AND (SELECT COUNT(*) FROM game_players WHERE game_id = OLD.game_id) <= 2
BEGIN
  SELECT RAISE(ABORT, 'a finished game needs at least 2 players');
END;

CREATE TRIGGER game_players_no_move_out_of_finished_game
BEFORE UPDATE OF game_id ON game_players
WHEN NEW.game_id <> OLD.game_id
  AND (SELECT status FROM games WHERE id = OLD.game_id) = 'finished'
  AND (SELECT COUNT(*) FROM game_players WHERE game_id = OLD.game_id) <= 2
BEGIN
  SELECT RAISE(ABORT, 'a finished game needs at least 2 players');
END;

-- ---------------------------------------------------------------- keeping pods apart

-- A player, their deck, whoever knocked them out and the game must all be in
-- the same pod.
CREATE TRIGGER game_players_same_pod_insert
BEFORE INSERT ON game_players
WHEN (SELECT pod_id FROM players WHERE id = NEW.player_id) IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id)
  OR (SELECT p.pod_id FROM decks d JOIN players p ON p.id = d.owner_id WHERE d.id = NEW.deck_id)
     IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id)
  OR (NEW.knocked_out_by_player_id IS NOT NULL
      AND (SELECT pod_id FROM players WHERE id = NEW.knocked_out_by_player_id)
          IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id))
BEGIN
  SELECT RAISE(ABORT, 'players, decks and the game must all be in the same pod');
END;

CREATE TRIGGER game_players_same_pod_update
BEFORE UPDATE OF game_id, player_id, deck_id, knocked_out_by_player_id ON game_players
WHEN (SELECT pod_id FROM players WHERE id = NEW.player_id) IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id)
  OR (SELECT p.pod_id FROM decks d JOIN players p ON p.id = d.owner_id WHERE d.id = NEW.deck_id)
     IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id)
  OR (NEW.knocked_out_by_player_id IS NOT NULL
      AND (SELECT pod_id FROM players WHERE id = NEW.knocked_out_by_player_id)
          IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id))
BEGIN
  SELECT RAISE(ABORT, 'players, decks and the game must all be in the same pod');
END;

-- Players and games stay in the pod they were created in.
CREATE TRIGGER players_stay_in_pod
BEFORE UPDATE OF pod_id ON players
WHEN NEW.pod_id IS NOT OLD.pod_id
BEGIN
  SELECT RAISE(ABORT, 'a player can''t move to another pod');
END;

CREATE TRIGGER games_stay_in_pod
BEFORE UPDATE OF pod_id ON games
WHEN NEW.pod_id IS NOT OLD.pod_id
BEGIN
  SELECT RAISE(ABORT, 'a game can''t move to another pod');
END;

-- A deck can change owner, but only to another player in the same pod.
CREATE TRIGGER decks_owner_same_pod
BEFORE UPDATE OF owner_id ON decks
WHEN (SELECT pod_id FROM players WHERE id = NEW.owner_id) IS NOT (SELECT pod_id FROM players WHERE id = OLD.owner_id)
BEGIN
  SELECT RAISE(ABORT, 'a deck can only move to a player in the same pod');
END;

-- A player can only be linked to an account that is a member of the pod.
CREATE TRIGGER players_user_is_member_insert
BEFORE INSERT ON players
WHEN NEW.user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM pod_members WHERE pod_id = NEW.pod_id AND user_id = NEW.user_id)
BEGIN
  SELECT RAISE(ABORT, 'that account isn''t a member of this pod');
END;

CREATE TRIGGER players_user_is_member_update
BEFORE UPDATE OF user_id ON players
WHEN NEW.user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM pod_members WHERE pod_id = NEW.pod_id AND user_id = NEW.user_id)
BEGIN
  SELECT RAISE(ABORT, 'that account isn''t a member of this pod');
END;

-- Leaving a pod unlinks you from its roster.
CREATE TRIGGER pod_members_unlink_players
AFTER DELETE ON pod_members
BEGIN
  UPDATE players SET user_id = NULL WHERE pod_id = OLD.pod_id AND user_id = OLD.user_id;
END;
