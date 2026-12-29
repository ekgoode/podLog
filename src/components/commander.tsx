import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { COLOR_NAMES, COLORS, type Color, type CommanderSuggestion } from "../../shared/types";
import { api } from "../api";

/** Name of a color identity for screen readers: "Black and green", "Colorless". */
export function colorsLabel(colors: string): string {
  if (colors === "") return "Colorless";
  const names = [...colors].map((c) => COLOR_NAMES[c as Color]);
  const text = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
  return text[0] + text.slice(1).toLowerCase();
}

/** A deck's colors as small mana-style dots. Nothing when the colors aren't known. */
export function ColorPips({ colors }: { colors: string | null | undefined }) {
  if (colors === null || colors === undefined) return null;
  const pips = colors === "" ? ["C"] : COLORS.filter((c) => colors.includes(c));
  return (
    <span className="pips" role="img" aria-label={colorsLabel(colors)}>
      {pips.map((c) => (
        <span key={c} className={`pip pip-${c}`} aria-hidden="true" />
      ))}
    </span>
  );
}

/** A deck name or commander line with the deck's colors after it. */
export function WithPips({ colors, children }: { colors: string | null | undefined; children: ReactNode }) {
  return (
    <>
      {children}
      {colors !== null && colors !== undefined && " "}
      <ColorPips colors={colors} />
    </>
  );
}

const MIN_QUERY = 2;
const DEBOUNCE_MS = 250;

/**
 * A text field that suggests commanders from Scryfall as you type. Picking
 * one fills in its exact name; `onPick` gets its colors. `partner` suggests
 * cards that can be a second commander (backgrounds too).
 */
export function CommanderField({
  label,
  value,
  onChange,
  onPick,
  partner = false,
  error,
  required,
  autoFocus,
  readOnly = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onPick: (card: CommanderSuggestion) => void;
  partner?: boolean;
  error?: string;
  required?: boolean;
  autoFocus?: boolean;
  /** Shown but not editable: no typing hint. */
  readOnly?: boolean;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const [suggestions, setSuggestions] = useState<CommanderSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [available, setAvailable] = useState(true);
  // Only search after the person types, not for a name loaded from a saved deck.
  const [typed, setTyped] = useState(false);
  const latest = useRef(0);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  function show() {
    clearTimeout(closeTimer.current);
    setOpen(true);
  }

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  // On a phone the list opens under the field, often behind the keyboard or the
  // button at the bottom. Bring the field to the top of the screen to make room.
  const hasSuggestions = suggestions.length > 0;
  useEffect(() => {
    if (open && hasSuggestions && typed) inputRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [open, hasSuggestions, typed]);

  useEffect(() => {
    if (!typed) return;
    const q = value.trim();
    if (q.length < MIN_QUERY) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const ticket = ++latest.current;
    const timer = setTimeout(() => {
      api.commanders(q, partner).then(
        (r) => {
          if (ticket !== latest.current) return;
          setSuggestions(r.suggestions);
          setAvailable(r.available);
          setActive(-1);
          setSearching(false);
        },
        () => {
          if (ticket !== latest.current) return;
          setSuggestions([]);
          setAvailable(false);
          setSearching(false);
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, typed, partner]);

  function pick(card: CommanderSuggestion) {
    latest.current++; // ignore any search still on its way
    onChange(card.name);
    onPick(card);
    setTyped(false);
    setSuggestions([]);
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open || suggestions.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      // Cycles through the suggestions, with -1 (back in the text) between the ends.
      setActive((i) => {
        const next = i + step;
        if (next >= suggestions.length) return -1;
        if (next < -1) return suggestions.length - 1;
        return next;
      });
    } else if (e.key === "Enter" && active >= 0 && active < suggestions.length) {
      e.preventDefault();
      pick(suggestions[active]!);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const q = value.trim();
  const showList = open && typed && q.length >= MIN_QUERY;
  const hint = !available
    ? "Card suggestions aren't available right now. Type the full name and it'll be checked later."
    : partner
      ? "Start typing, then pick the partner or background."
      : "Start typing, then pick your commander.";
  const describedBy = [readOnly ? null : hintId, error ? errorId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="field commander-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList && suggestions.length > 0}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 && active < suggestions.length ? `${listId}-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint="search"
        required={required}
        autoFocus={autoFocus}
        maxLength={200}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setTyped(true);
          show();
        }}
        onFocus={show}
        // Let a tap on a suggestion land before the list closes.
        onBlur={() => {
          clearTimeout(closeTimer.current);
          closeTimer.current = setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={onKeyDown}
      />
      {!readOnly && (
        <p id={hintId} className="hint">
          {hint}
        </p>
      )}
      {showList && (
        <div className="suggestions-wrap">
          {suggestions.length > 0 ? (
            <ul id={listId} role="listbox" aria-label={`${label} suggestions`} className="suggestions">
              {suggestions.map((card, i) => (
                <li
                  key={card.name}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? "active" : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(card)}
                >
                  <span className="suggestion-name">{card.name}</span>
                  <ColorPips colors={card.colorIdentity} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint suggestions-status" role="status">
              {searching ? "Searching…" : available ? `No ${partner ? "partners or backgrounds" : "commanders"} match "${q}".` : null}
            </p>
          )}
        </div>
      )}
      {error && (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
