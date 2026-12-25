"use client";

import { useMemo, useState } from "react";
import { IconX } from "@tabler/icons-react";

type TagInputProps = {
  label: string;
  selectedTags: string[];
  onChange: (tags: string[]) => void;
  suggestions: string[];
  placeholder?: string;
};

function normalizeTag(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export default function TagInput({
  label,
  selectedTags,
  onChange,
  suggestions,
  placeholder = "Type a tag and press Enter",
}: TagInputProps) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);

  const availableSuggestions = useMemo(() => {
    const selected = new Set(selectedTags.map((t) => t.toLowerCase()));
    const query = value.trim().toLowerCase();
    return suggestions
      .filter((tag) => !selected.has(tag.toLowerCase()))
      .filter((tag) => (query ? tag.toLowerCase().includes(query) : true))
      .slice(0, 8);
  }, [selectedTags, suggestions, value]);

  function addTag(raw: string) {
    const tag = normalizeTag(raw);
    if (!tag) return;
    if (selectedTags.some((t) => t.toLowerCase() === tag.toLowerCase())) return;
    onChange([...selectedTags, tag]);
    setValue("");
  }

  function removeTag(tag: string) {
    onChange(selectedTags.filter((t) => t !== tag));
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTag(value);
    } else if (e.key === "Backspace" && !value && selectedTags.length > 0) {
      onChange(selectedTags.slice(0, -1));
    }
  }

  return (
    <div className="relative">
      <label className="mb-1.5 block text-[13px] font-medium leading-5 text-[var(--foreground)]">{label}</label>
      <div className="field-surface rounded-[6px] px-2.5 py-2">
        {selectedTags.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {selectedTags.map((tag) => (
              <span
                key={tag}
                data-slot="badge"
                className="shadow-badge inline-flex h-5 items-center gap-1 rounded-full bg-[var(--muted-surface)] px-2 text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--foreground)]"
              >
                {tag}
                <button
                  type="button"
                  onClick={() => removeTag(tag)}
                  aria-label={`Remove ${tag}`}
                  className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <IconX size={10} stroke={2.2} />
                </button>
              </span>
            ))}
          </div>
        )}
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          className="w-full bg-transparent text-[13px] font-medium text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]/70"
        />
      </div>
      {focused && availableSuggestions.length > 0 && (
        <div
          data-slot="popover-content"
          className="shadow-menu absolute left-0 right-0 z-30 mt-1 rounded-[8px] bg-[var(--popover)] p-1 text-[var(--popover-foreground)]"
        >
          {availableSuggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addTag(tag)}
              className="block w-full rounded-[4px] px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors hover:bg-[var(--accent)]"
            >
              {tag}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
