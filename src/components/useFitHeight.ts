import { useEffect, type RefObject } from "react";

function fit(el: HTMLTextAreaElement) {
  // Inside a folded section there's nothing to measure: it would lock in a height of 0.
  if (!el.clientWidth) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/** Keeps a text box as tall as what's in it. */
export function useFitHeight(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useEffect(() => {
    if (ref.current) fit(ref.current);
  }, [ref, value]);
  // Also measure when the width changes: the section opening (from 0) or the window resizing.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      // Next frame, so resizing the box doesn't happen inside its own resize notice.
      frame = requestAnimationFrame(() => fit(el));
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [ref]);
}
