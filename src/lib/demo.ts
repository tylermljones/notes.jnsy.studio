// The filled-in example at /demo: the journal for jnsy.studio itself, so a first visit shows
// what a finished project looks like instead of an empty list.

import { newJournal, type Journal, type TasteItem } from "./journal.ts";

export const DEMO_PATH = "/demo";

/** A fixed id, so a second visit opens the same copy. Sync skips it (see `isDemo`). */
export const DEMO_ID = "demo-jnsy-studio";

export const isDemo = (j: { id: string }) => j.id === DEMO_ID;

/** Pictures in `public/demo/`, keyed by the file slot each one fills. */
export const DEMO_FILES: Record<string, string> = {
  draft: "/demo/before.jpg",
  "taste/before-work": "/demo/before-work.jpg",
  final: "/demo/now.jpg",
  "release/system": "/demo/system.jpg",
  "release/project": "/demo/now-project.jpg",
};

const at = Date.UTC(2026, 11, 24);

const link = (id: string, title: string, url: string, note: string): TasteItem => ({ id, kind: "link", title, url, note, createdAt: at });
const image = (id: string, title: string, note: string): TasteItem => ({ id, kind: "image", title, note, createdAt: at });
const asset = (id: string, name: string, kind: string, why: string) => ({ id, name, kind, why, hasFile: false, createdAt: at });
const note = (id: string, text: string, resolved: boolean) => ({ id, text, resolved, createdAt: at });
const picture = (name: string) => ({ name, size: 0, type: "image/jpeg", addedAt: at });

export function demoJournal(): Journal {
  return {
    ...newJournal("jnsy.studio (example)", "software", at),
    id: DEMO_ID,
    lastStage: "release",
    brief: {
      inspiration: "The bookshelf on diarmada.com, and the way jxel.dev presents a person's work. For the look: early 2000s screens and blurred artwork, with sharp text that stays easy to read.",
      idea: "A portfolio for software product roles that shows the product thinking and the engineering behind each project. It looks like a signal that is slightly damaged and locks into focus.",
      wants: "In a couple of minutes a hiring manager knows who I am, has seen real work and knows how to reach me.",
    },
    taste: [
      link("diarmada", "diarmada.com", "https://diarmada.com", "The shelf that reacts as you point at it. Borrowed the idea, not the art."),
      link("jxel", "jxel.dev", "https://jxel.dev", "A reference for how to present work."),
      link("vv", "Visualize Value", "https://visualizevalue.com", "One idea per picture, a few shapes, lots of space. Set the direction for the project drawings."),
      image("before-work", "An earlier work page", "Kept for comparison."),
    ],
    assets: [
      asset("system", "The jnsy design system", "design", "One set of colours, fonts, pictures and motion rules, so every page reads as one thing. Paper to read on, a blue screen for the menu and hero, IBM Plex Sans for reading and VT323 for screen lettering."),
      asset("writeups", "Project write-ups", "writing", "Each opens with the problem, my call and the result, so a skimmer gets the product story first."),
      asset("clip", "Stillness recording", "video", "Shows the piece in use. A drawing can't."),
      asset("shelf", "Records and books shelf", "page", "Shows taste and where the judgement was trained, without padding the CV."),
      asset("cv", "CV", "document", "One click from any page."),
      asset("blog", "Blog", "writing", "Posts drafted from my learning journal, published only once I approve them."),
    ],
    draft: picture("before.jpg"),
    auditNotes: [
      note("product", "The home page is good looking but never says product.", true),
      note("phone", "Project pages run off the side of a phone screen.", true),
      note("stale", "The CV and a blog post describe features that no longer exist.", true),
      note("layers", "Put the product story first and keep the engineering underneath.", true),
      note("people", "Show someone using the projects.", false),
    ],
    tighten:
      "Moved every page to the new design system: square corners, blurred artwork, sharp text.\nDarkened a red that was just too faint on the new paper colour (4.49 contrast where 4.5 is the minimum).\nRewrote the intro to lead with product.\nSplit each project page into the product story, then how it's built.\nCut the flipping record crate, the grain-to-type headline and two scroll effects.\nHid the sound page until there are real examples to play.",
    final: picture("now.jpg"),
    releaseItems: [
      link("live", "jnsy.studio", "https://jnsy.studio", "Live."),
      link("case", "How Creative Journal was made", "https://jnsy.studio/work/creative-journal", "The write-up for this app."),
      image("system", "The design system", "Signal Locked: the colours and type, and what each is for."),
      image("project", "A project page", "The work leads, the write-up follows."),
    ],
    reflection: "Several things that worked technically still got cut because they got in the way of reading. The next gap is evidence from people using the work, not more polish.",
  };
}
