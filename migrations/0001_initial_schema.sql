-- Migration number: 0001
-- Initial podlog schema: players, decks, games and who played in each game.
--
-- Never edit this file once it has been applied anywhere. Put schema changes
-- in a new migration file instead.

CREATE TABLE players (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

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
  -- Imported decks must say where they came from.
  CHECK (source = 'manual' OR url IS NOT NULL),
  UNIQUE (owner_id, name)
);

CREATE INDEX decks_owner_id ON decks (owner_id);

CREATE TABLE games (
  id          INTEGER PRIMARY KEY,
  -- Calendar date the game was played, YYYY-MM-DD.
  played_on   TEXT    NOT NULL CHECK (played_on IS date(played_on)),
  turns       INTEGER CHECK (turns IS NULL OR turns > 0),
  status      TEXT    NOT NULL DEFAULT 'in_progress'
                      CHECK (status IN ('in_progress', 'finished')),
  result      TEXT    CHECK (result IS NULL OR result IN ('win', 'draw')),
  -- How the game was won, e.g. combat, combo, commander damage, alt win.
  win_type    TEXT    CHECK (win_type IS NULL OR length(trim(win_type)) > 0),
  notes       TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- A finished game has a result; a game in progress does not.
  CHECK ((status = 'finished') = (result IS NOT NULL)),
  -- Only a win has a win type.
  CHECK (win_type IS NULL OR result IS 'win')
);

CREATE INDEX games_played_on ON games (played_on);

CREATE TABLE game_players (
  id                        INTEGER PRIMARY KEY,
  game_id                   INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  player_id                 INTEGER NOT NULL REFERENCES players (id) ON DELETE RESTRICT,
  deck_id                   INTEGER NOT NULL REFERENCES decks (id) ON DELETE RESTRICT,
  -- Seats 1 to 6. With one seat per player and no shared seats, a game can
  -- have at most 6 players.
  seat                      INTEGER NOT NULL CHECK (seat BETWEEN 1 AND 6),
  knocked_out_turn          INTEGER CHECK (knocked_out_turn IS NULL OR knocked_out_turn > 0),
  knocked_out_by_player_id  INTEGER REFERENCES players (id) ON DELETE RESTRICT,
  won                       INTEGER NOT NULL DEFAULT 0 CHECK (won IN (0, 1)),
  UNIQUE (game_id, player_id),
  UNIQUE (game_id, seat),
  -- Nobody is credited with knocking themselves out.
  CHECK (knocked_out_by_player_id IS NULL OR knocked_out_by_player_id <> player_id),
  -- "Knocked out by" needs a knock-out turn.
  CHECK (knocked_out_by_player_id IS NULL OR knocked_out_turn IS NOT NULL),
  -- A winner was not knocked out.
  CHECK (won = 0 OR knocked_out_turn IS NULL)
);

CREATE INDEX game_players_player_id ON game_players (player_id);
CREATE INDEX game_players_deck_id ON game_players (deck_id);

-- At most one winner per game.
CREATE UNIQUE INDEX game_players_one_winner ON game_players (game_id) WHERE won = 1;

-- A game needs at least 2 players before it can be finished. (The upper limit
-- of 6 comes from the seat constraints above.)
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

-- Removing a player may not leave a finished game with fewer than 2 players.
-- (Deleting the whole game cascades through here once the game row is gone,
-- so the subquery finds no finished game and the delete is allowed.)
CREATE TRIGGER game_players_keep_two_in_finished_game
BEFORE DELETE ON game_players
WHEN (SELECT status FROM games WHERE id = OLD.game_id) = 'finished'
  AND (SELECT COUNT(*) FROM game_players WHERE game_id = OLD.game_id) <= 2
BEGIN
  SELECT RAISE(ABORT, 'a finished game needs at least 2 players');
END;

-- Moving a player row to another game is the same as removing it from this one.
CREATE TRIGGER game_players_no_move_out_of_finished_game
BEFORE UPDATE OF game_id ON game_players
WHEN NEW.game_id <> OLD.game_id
  AND (SELECT status FROM games WHERE id = OLD.game_id) = 'finished'
  AND (SELECT COUNT(*) FROM game_players WHERE game_id = OLD.game_id) <= 2
BEGIN
  SELECT RAISE(ABORT, 'a finished game needs at least 2 players');
END;
