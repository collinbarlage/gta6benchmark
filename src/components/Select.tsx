import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** CSS color for the label text. */
  color?: string;
}

interface Props<T extends string> {
  /** Matches a <label htmlFor>; the trigger is a <button>, which labels can target. */
  id: string;
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onChange: (value: T) => void;
  /** Shown when `value` matches no option (e.g. "" before the user picks). */
  placeholder?: string;
}

/** Build options from a plain list where value and label are the same, optionally with a text color each. */
export function optionsOf<T extends string>(values: readonly T[], colorOf?: (value: T) => string): SelectOption<T>[] {
  return values.map((v) => ({ value: v, label: v, color: colorOf?.(v) }));
}

/**
 * Dropdown that always opens *below* the field (native <select> menus on macOS open
 * over the control). Follows the WAI-ARIA "select-only combobox" pattern: focus stays
 * on the trigger and aria-activedescendant tracks the highlighted option.
 */
export function Select<T extends string>({ id, value, options, onChange, placeholder = "Choose…" }: Props<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typeahead = useRef({ text: "", at: 0 });

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = options[selectedIndex];

  const openList = () => {
    setActive(Math.max(0, selectedIndex));
    setOpen(true);
  };
  const pick = (i: number) => {
    const o = options[i];
    if (o) onChange(o.value);
    setOpen(false);
  };

  // Close when clicking anywhere outside.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) openList();
        else setActive((a) => Math.min(a + 1, last));
        return;
      case "ArrowUp":
        e.preventDefault();
        if (!open) openList();
        else setActive((a) => Math.max(a - 1, 0));
        return;
      case "Home":
        if (open) (e.preventDefault(), setActive(0));
        return;
      case "End":
        if (open) (e.preventDefault(), setActive(last));
        return;
      case "Enter":
      case " ":
        e.preventDefault();
        if (open) pick(active);
        else openList();
        return;
      case "Escape":
        if (open) (e.preventDefault(), setOpen(false));
        return;
      case "Tab":
        setOpen(false);
        return;
    }
    // Typeahead: jump to the first option starting with the typed characters.
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = Date.now();
      const t = typeahead.current;
      t.text = (now - t.at > 700 ? "" : t.text) + e.key.toLowerCase();
      t.at = now;
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(t.text));
      if (i >= 0) {
        if (open) setActive(i);
        else onChange(options[i].value);
      }
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-listbox`}
        aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        className="input flex items-center justify-between gap-2 text-left"
      >
        <span
          className={`truncate ${selected ? "" : "text-night-500"}`}
          style={selected?.color ? { color: selected.color } : undefined}
        >
          {selected?.label ?? placeholder}
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className={`size-4 shrink-0 text-night-400 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 8l4 4 4-4" />
        </svg>
      </button>

      {open && (
        <ul
          ref={list}
          id={`${id}-listbox`}
          role="listbox"
          aria-labelledby={id}
          className="absolute top-full z-30 mt-1 max-h-72 w-full min-w-max overflow-auto rounded-lg border border-night-700 bg-night-900 py-1 shadow-xl shadow-black/40"
        >
          {options.map((o, i) => (
            <li
              key={o.value || "__empty"}
              id={`${id}-opt-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.value === value}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(i)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm ${
                i === active ? "bg-glow-600/20 text-white" : "text-night-200"
              }`}
            >
              <span aria-hidden="true" className="w-3 text-glow-400">
                {o.value === value ? "✓" : ""}
              </span>
              <span style={o.color ? { color: o.color } : undefined}>{o.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
