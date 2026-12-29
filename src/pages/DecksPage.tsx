import type { Deck } from "../../shared/types";
import { api } from "../api";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { navigate } from "../router";
import { usePod } from "../session";
import { useLoad } from "../useLoad";
import { commanderLine } from "./deckText";

export function DecksPage() {
  const pod = usePod();
  const [decks, reload] = useLoad(() => api.decks(pod.id), [pod.id]);

  // The API sorts by owner then deck name, so groups come out in order.
  const groups: { owner: string; decks: Deck[] }[] = [];
  if (decks.state === "ready") {
    for (const deck of decks.data) {
      const last = groups.at(-1);
      if (last && last.owner === deck.ownerName) last.decks.push(deck);
      else groups.push({ owner: deck.ownerName, decks: [deck] });
    }
  }

  return (
    <Page
      title="Decks"
      eyebrow={pod.name}
      action={
        pod.permissions.addDecks ? (
          <button type="button" className="primary" onClick={() => navigate("/decks/new")}>
            Add deck
          </button>
        ) : (
          <button type="button" className="primary" onClick={() => navigate("/pod/me")}>
            Add yourself to add decks
          </button>
        )
      }
    >
      {decks.state === "loading" && <Loading />}
      {decks.state === "error" && <Notice onRetry={reload}>{decks.message}</Notice>}
      {decks.state === "ready" && groups.length === 0 && <Empty>No decks yet.</Empty>}
      {groups.map((group) => (
        <section key={group.owner} aria-label={`${group.owner}'s decks`}>
          <h2>{group.owner}</h2>
          <ul className="list">
            {group.decks.map((d) => (
              <RowLink key={d.id} to={`/decks/${d.id}`} title={d.name} detail={commanderLine(d)} />
            ))}
          </ul>
        </section>
      ))}
    </Page>
  );
}
