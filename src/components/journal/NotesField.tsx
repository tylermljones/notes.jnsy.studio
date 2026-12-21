"use client";

import { useEffect, useRef } from "react";

/** A labelled text box that grows with what's typed. */
export function NotesField({
  label,
  hint,
  value,
  onChange,
  rows = 3,
  placeholder,
}: {
  placeholder?: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {hint && <span className="field-hint muted">{hint}</span>}
      <textarea ref={ref} rows={rows} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
