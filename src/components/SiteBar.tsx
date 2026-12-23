"use client";

import type { DragEvent } from "react";

// A file dropped here would otherwise open in the tab and replace the app.
const ignoreDrop = (e: DragEvent) => e.preventDefault();

/** The blue strip across the top of every page, the same way back home as on jnsy.studio. */
export function SiteBar() {
  return (
    <nav className="site-bar" aria-label="Site" onDragOver={ignoreDrop} onDrop={ignoreDrop}>
      <a href="https://jnsy.studio">jnsy.studio</a>
    </nav>
  );
}
