import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

interface Props {
  label: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  /** Show an "×" button to clear the value. */
  clearable?: boolean;
}

const MAX_VISIBLE = 60;

/** Matches when every whitespace-separated term appears (case-insensitive). "4070 ti" finds "RTX 4070 Ti SUPER". */
function matches(option: string, q: string) {
  const o = option.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((t) => o.includes(t));
}

export function Combobox({ label, options, value, onChange, placeholder, required, clearable }: Props) {
  const id = useId();
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => setText(value), [value]);

  const filtered = useMemo(() => {
    const q = text === value ? "" : text; // show everything when the box holds the current selection
    return (q ? options.filter((o) => matches(o, q)) : options).slice(0, MAX_VISIBLE);
  }, [options, text, value]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const pick = (v: string) => {
    onChange(v);
    setText(v);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (filtered[active]) pick(filtered[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
      setText(value);
    }
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-night-300">
        {label}
        {required && <span className="text-glow-400"> *</span>}
      </label>
      <div className="relative">
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && filtered[active] ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          className="input pr-9"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
            if (value) onChange("");
          }}
          onFocus={(e) => {
            setOpen(true);
            e.target.select();
          }}
          onBlur={() => {
            setOpen(false);
            setText(value);
          }}
          onKeyDown={onKeyDown}
        />
        {clearable && value && (
          <button
            type="button"
            aria-label={`Clear ${label}`}
            className="absolute inset-y-0 right-0 px-3 text-night-500 hover:text-night-200"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick("")}
          >
            ×
          </button>
        )}
      </div>
      {open && (
        <ul
          id={`${id}-list`}
          ref={listRef}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-night-700 bg-night-900 py-1 shadow-xl"
        >
          {filtered.length === 0 && <li className="px-3 py-2 text-sm text-night-500">No matches</li>}
          {filtered.map((o, i) => (
            <li
              key={o}
              id={`${id}-opt-${i}`}
              data-index={i}
              role="option"
              aria-selected={o === value}
              className={`cursor-pointer px-3 py-1.5 text-sm ${i === active ? "bg-glow-500/20 text-white" : "text-night-300"} ${o === value ? "font-semibold" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o)}
            >
              {o}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
