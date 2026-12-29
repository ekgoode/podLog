import type { Deck, DeckSource } from "../../shared/types";
import { WithPips } from "../components/commander";

export function commanderLine(deck: Pick<Deck, "commander" | "partnerCommander">): string {
  return deck.partnerCommander ? `${deck.commander} + ${deck.partnerCommander}` : deck.commander;
}

/** A deck's name with its colors, and a tag when its commander name needs fixing. */
export function DeckTitle({ deck }: { deck: Pick<Deck, "name" | "colorIdentity" | "commanderStatus"> }) {
  return (
    <>
      <WithPips colors={deck.colorIdentity}>{deck.name}</WithPips>
      {deck.commanderStatus === "not_found" && <span className="badge badge-warn">Check commander name</span>}
    </>
  );
}

export const SOURCE_LABELS: Record<DeckSource, string> = {
  archidekt: "Archidekt",
  moxfield: "Moxfield",
  manual: "Manual",
};
