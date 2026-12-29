-- Deck colors, worked out from the commander (and partner) on Scryfall.
--
-- color_identity: the deck's colors in WUBRG order, e.g. 'WUG'. '' means
--   colorless. NULL means not known yet.
-- commander_status: 'ok' when the commander names matched real cards that can
--   be commanders, 'not_found' when they didn't, NULL when not checked yet
--   (new decks before a lookup, or Scryfall was unreachable).
-- commander_checked_at: when a lookup last ran, so failed lookups aren't
--   retried on every request.

ALTER TABLE decks ADD COLUMN color_identity TEXT
  CHECK (color_identity IS NULL OR (length(color_identity) <= 5 AND color_identity NOT GLOB '*[^WUBRG]*'));

ALTER TABLE decks ADD COLUMN commander_status TEXT
  CHECK (commander_status IS NULL OR commander_status IN ('ok', 'not_found'));

ALTER TABLE decks ADD COLUMN commander_checked_at TEXT;

-- Colors are only known for a commander that checked out.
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
