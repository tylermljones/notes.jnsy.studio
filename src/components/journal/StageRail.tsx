"use client";

import { useEffect, useState } from "react";
import { STAGES, type Journal, type StageId } from "@/lib/journal";

/** Does this section have anything in it yet? Shown as a dot in the rail. */
export function hasContent(j: Journal, id: StageId): boolean {
  switch (id) {
    case "brief": return Object.values(j.brief).some((t) => t.trim());
    case "taste": return j.taste.length > 0;
    case "assets": return j.assets.length > 0;
    case "draft": return j.draft !== null;
    case "audit": return j.auditNotes.length > 0 || j.draft?.sessionId !== undefined;
    case "tighten": return j.tighten.trim() !== "";
    case "release": return j.final !== null || (j.releaseItems?.length ?? 0) > 0 || j.reflection.trim() !== "";
  }
}

/** A sticky list of jump links to the sections of the one page. The section in view is marked. */
export function StageRail({ journal, onJump }: { journal: Journal; onJump: (id: StageId) => void }) {
  const [current, setCurrent] = useState<StageId>("brief");

  useEffect(() => {
    const els = STAGES.map((s) => document.getElementById(`stage-${s.id}`)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setCurrent(visible.target.id.replace("stage-", "") as StageId);
      },
      { rootMargin: "-10% 0px -70% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <nav className="stage-rail" aria-label="Stages">
      {STAGES.map((s) => (
        <a key={s.id} href={`#stage-${s.id}`} onClick={() => onJump(s.id)} className={current === s.id ? "current" : undefined} aria-current={current === s.id ? "true" : undefined}>
          <span className={`dot${hasContent(journal, s.id) ? " on" : ""}`} aria-hidden />
          {s.step > 0 ? `${s.step} ` : ""}
          {s.label}
        </a>
      ))}
    </nav>
  );
}
