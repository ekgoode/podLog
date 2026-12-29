import type { Deck, DeckSource } from "../../shared/types";

export function commanderLine(deck: Pick<Deck, "commander" | "partnerCommander">): string {
  return deck.partnerCommander ? `${deck.commander} + ${deck.partnerCommander}` : deck.commander;
}

export const SOURCE_LABELS: Record<DeckSource, string> = {
  archidekt: "Archidekt",
  moxfield: "Moxfield",
  manual: "Manual",
};
