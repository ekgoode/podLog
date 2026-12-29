/**
 * The deck columns every deck query returns (as `Deck`). `d` is decks.
 * Outside a pod, playerId is null and the owner's name is their display name.
 */
export const DECK_COLUMNS = `
  d.id, d.name, d.commander, d.partner_commander AS partnerCommander, d.source, d.url,
  d.color_identity AS colorIdentity, d.commander_status AS commanderStatus, d.bracket,
  d.owner_user_id AS ownerUserId`;

/**
 * Decks as seen from one pod (bind the pod id first): the pod's decks for
 * players with no account, and the decks of the pod's members. Adds playerId
 * and ownerName for that pod. Filter further with `WHERE ...` on `d`.
 */
export const POD_DECKS = `
  SELECT ${DECK_COLUMNS},
         COALESCE(d.owner_player_id, lp.id) AS playerId,
         COALESCE(op.name, lp.name, u.display_name) AS ownerName
  FROM decks d
  LEFT JOIN players op ON op.id = d.owner_player_id
  LEFT JOIN users u ON u.id = d.owner_user_id
  LEFT JOIN players lp ON lp.user_id = d.owner_user_id AND lp.pod_id = ?1
  WHERE (op.pod_id = ?1
         OR EXISTS (SELECT 1 FROM pod_members m WHERE m.pod_id = ?1 AND m.user_id = d.owner_user_id))`;

/** Same, but also decks of former members that were played in this pod's games. */
export const POD_DECKS_INCLUDING_PLAYED = POD_DECKS.replace(
  "WHERE (op.pod_id = ?1",
  `WHERE (op.pod_id = ?1
         OR EXISTS (SELECT 1 FROM game_players gp JOIN games g ON g.id = gp.game_id
                    WHERE gp.deck_id = d.id AND g.pod_id = ?1)`,
);
