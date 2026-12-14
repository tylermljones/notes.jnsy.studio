import type { Journal } from "@/lib/journal";
import type { Engine } from "@/lib/engine";
import type { UpdateJournal } from "./useJournal";

export type StageProps = { journal: Journal; update: UpdateJournal };
/** For the sections that play audio. All of them share the one engine. */
export type AudioStageProps = StageProps & { engine: Engine };
