-- A deck's bracket: how strong it is, set by its owner. '1' to '5', or 'cedh'.
-- NULL means not set (every deck from before this migration).
--
-- A game's bracket isn't stored: it's worked out from its decks' brackets
-- when the game is read (gameBracket in shared/types.ts), so setting a
-- bracket on an older deck also fills in its past games.

ALTER TABLE decks ADD COLUMN bracket TEXT
  CHECK (bracket IS NULL OR bracket IN ('1', '2', '3', '4', '5', 'cedh'));
