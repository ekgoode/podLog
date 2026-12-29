-- Decks belong to people, not pods.
--
-- * A deck belongs to an account (owner_user_id): you add it once and can play
--   it in every pod you're in.
-- * Players without an account (added to a pod by name) can still have decks:
--   those belong to the player (owner_player_id) and stay in that pod. When the
--   player is linked to an account, their decks move to the account.
--
-- Every deck has exactly one of the two owners.
--
-- SQLite can't change decks.owner_id in place, and game_players points at decks
-- with ON DELETE RESTRICT (which applies even to DROP TABLE), so both tables
-- are copied aside, dropped, recreated and copied back, as in 0002. Their
-- triggers go with them and are recreated at the end.

CREATE TABLE tmp_decks AS SELECT * FROM decks;
CREATE TABLE tmp_game_players AS SELECT * FROM game_players;

DROP TABLE game_players;
DROP TABLE decks;

CREATE TABLE decks (
  id                    INTEGER PRIMARY KEY,
  owner_user_id         INTEGER REFERENCES users (id) ON DELETE RESTRICT,
  owner_player_id       INTEGER REFERENCES players (id) ON DELETE RESTRICT,
  name                  TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  commander             TEXT    NOT NULL CHECK (length(trim(commander)) > 0),
  partner_commander     TEXT    CHECK (partner_commander IS NULL OR length(trim(partner_commander)) > 0),
  source                TEXT    NOT NULL DEFAULT 'manual'
                                CHECK (source IN ('archidekt', 'moxfield', 'manual')),
  url                   TEXT    CHECK (url IS NULL OR url LIKE 'https://%' OR url LIKE 'http://%'),
  created_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- As 0003.
  color_identity        TEXT    CHECK (color_identity IS NULL
                                       OR (length(color_identity) <= 5 AND color_identity NOT GLOB '*[^WUBRG]*')),
  commander_status      TEXT    CHECK (commander_status IS NULL OR commander_status IN ('ok', 'not_found')),
  commander_checked_at  TEXT,
  CHECK (source = 'manual' OR url IS NOT NULL),
  CHECK ((owner_user_id IS NULL) <> (owner_player_id IS NULL)),
  UNIQUE (owner_user_id, name),
  UNIQUE (owner_player_id, name)
);

CREATE INDEX decks_owner_user_id ON decks (owner_user_id);
CREATE INDEX decks_owner_player_id ON decks (owner_player_id);

-- Same as 0002.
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

-- Copy the decks back. Decks of linked players move to the account. Someone
-- with a deck of the same name in two pods keeps the first as it is; the
-- others get the pod's name added (and the deck's id too, in the unlikely case
-- that's still taken).
WITH moved AS (
  SELECT d.*, p.user_id AS user_id, pods.name AS pod_name,
         EXISTS (
           SELECT 1 FROM tmp_decks d2 JOIN players p2 ON p2.id = d2.owner_id
           WHERE p2.user_id = p.user_id AND d2.name = d.name AND d2.id < d.id
         ) AS clash
  FROM tmp_decks d
  JOIN players p ON p.id = d.owner_id
  JOIN pods ON pods.id = p.pod_id
)
INSERT INTO decks (id, owner_user_id, owner_player_id, name, commander, partner_commander, source, url,
                   created_at, color_identity, commander_status, commander_checked_at)
SELECT id,
       user_id,
       CASE WHEN user_id IS NULL THEN owner_id END,
       CASE
         WHEN user_id IS NULL OR NOT clash THEN name
         WHEN EXISTS (SELECT 1 FROM moved m2 WHERE m2.user_id = moved.user_id
                      AND m2.name = moved.name || ' (' || moved.pod_name || ')')
           THEN name || ' (' || pod_name || ' ' || id || ')'
         ELSE name || ' (' || pod_name || ')'
       END,
       commander, partner_commander, source, url, created_at,
       color_identity, commander_status, commander_checked_at
FROM moved;

INSERT INTO game_players (id, game_id, player_id, deck_id, seat, knocked_out_turn, knocked_out_by_player_id, won)
SELECT id, game_id, player_id, deck_id, seat, knocked_out_turn, knocked_out_by_player_id, won FROM tmp_game_players;

DROP TABLE tmp_game_players;
DROP TABLE tmp_decks;

-- ---------------------------------------------------------------- deck rules

-- As 0003: colors are only known for a commander that checked out.
CREATE TRIGGER decks_colors_need_ok_commander_insert
BEFORE INSERT ON decks
WHEN NEW.color_identity IS NOT NULL AND NEW.commander_status IS NOT 'ok'
BEGIN
  SELECT RAISE(ABORT, 'deck colors need a checked commander');
END;

CREATE TRIGGER decks_colors_need_ok_commander_update
BEFORE UPDATE OF color_identity, commander_status ON decks
WHEN NEW.color_identity IS NOT NULL AND NEW.commander_status IS NOT 'ok'
BEGIN
  SELECT RAISE(ABORT, 'deck colors need a checked commander');
END;

-- A player with an account has no decks of their own: the account has them.
CREATE TRIGGER decks_player_has_no_account_insert
BEFORE INSERT ON decks
WHEN NEW.owner_player_id IS NOT NULL
  AND (SELECT user_id FROM players WHERE id = NEW.owner_player_id) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'that player has an account, so their decks belong to it');
END;

CREATE TRIGGER decks_player_has_no_account_update
BEFORE UPDATE OF owner_player_id ON decks
WHEN NEW.owner_player_id IS NOT NULL
  AND (SELECT user_id FROM players WHERE id = NEW.owner_player_id) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'that player has an account, so their decks belong to it');
END;

-- A pod's deck can move to another player in the same pod, but not between a
-- pod and an account (except by linking, below) or between accounts.
CREATE TRIGGER decks_owner_stays
BEFORE UPDATE OF owner_user_id, owner_player_id ON decks
WHEN NOT (
  -- pod deck to another player in the same pod
  (OLD.owner_player_id IS NOT NULL AND NEW.owner_player_id IS NOT NULL
   AND (SELECT pod_id FROM players WHERE id = NEW.owner_player_id)
       IS (SELECT pod_id FROM players WHERE id = OLD.owner_player_id))
  -- unchanged account
  OR (OLD.owner_user_id IS NOT NULL AND NEW.owner_user_id IS OLD.owner_user_id)
  -- the player was linked to this account
  OR (OLD.owner_player_id IS NOT NULL AND NEW.owner_user_id IS NOT NULL
      AND (SELECT user_id FROM players WHERE id = OLD.owner_player_id) IS NEW.owner_user_id)
)
BEGIN
  SELECT RAISE(ABORT, 'a deck can only move to a player in the same pod');
END;

-- Linking a player to an account moves the player's decks to the account.
-- Names that clash with the account's decks get the pod's name added.
CREATE TRIGGER players_link_moves_decks
AFTER UPDATE OF user_id ON players
WHEN NEW.user_id IS NOT NULL AND OLD.user_id IS NULL
BEGIN
  UPDATE decks
  SET owner_user_id = NEW.user_id,
      owner_player_id = NULL,
      name = CASE
        WHEN NOT EXISTS (SELECT 1 FROM decks d2 WHERE d2.owner_user_id = NEW.user_id AND d2.name = decks.name)
          THEN decks.name
        WHEN NOT EXISTS (SELECT 1 FROM decks d2 WHERE d2.owner_user_id = NEW.user_id
                         AND d2.name = decks.name || ' (' || (SELECT name FROM pods WHERE id = NEW.pod_id) || ')')
          THEN decks.name || ' (' || (SELECT name FROM pods WHERE id = NEW.pod_id) || ')'
        ELSE decks.name || ' (' || (SELECT name FROM pods WHERE id = NEW.pod_id) || ' ' || decks.id || ')'
      END
  WHERE owner_player_id = NEW.id;
END;

-- ---------------------------------------------------------------- game rules (as 0001 and 0002)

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

-- A player, whoever knocked them out and the game must be in the same pod. A
-- pod's deck must be from that pod too. Account decks can be played in any of
-- the owner's pods; the Worker checks that (the owner may leave a pod later,
-- and their old games must stay editable, so the database can't).
CREATE TRIGGER game_players_same_pod_insert
BEFORE INSERT ON game_players
WHEN (SELECT pod_id FROM players WHERE id = NEW.player_id) IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id)
  OR ((SELECT owner_player_id FROM decks WHERE id = NEW.deck_id) IS NOT NULL
      AND (SELECT p.pod_id FROM decks d JOIN players p ON p.id = d.owner_player_id WHERE d.id = NEW.deck_id)
          IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id))
  OR (NEW.knocked_out_by_player_id IS NOT NULL
      AND (SELECT pod_id FROM players WHERE id = NEW.knocked_out_by_player_id)
          IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id))
BEGIN
  SELECT RAISE(ABORT, 'players, decks and the game must all be in the same pod');
END;

CREATE TRIGGER game_players_same_pod_update
BEFORE UPDATE OF game_id, player_id, deck_id, knocked_out_by_player_id ON game_players
WHEN (SELECT pod_id FROM players WHERE id = NEW.player_id) IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id)
  OR ((SELECT owner_player_id FROM decks WHERE id = NEW.deck_id) IS NOT NULL
      AND (SELECT p.pod_id FROM decks d JOIN players p ON p.id = d.owner_player_id WHERE d.id = NEW.deck_id)
          IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id))
  OR (NEW.knocked_out_by_player_id IS NOT NULL
      AND (SELECT pod_id FROM players WHERE id = NEW.knocked_out_by_player_id)
          IS NOT (SELECT pod_id FROM games WHERE id = NEW.game_id))
BEGIN
  SELECT RAISE(ABORT, 'players, decks and the game must all be in the same pod');
END;
