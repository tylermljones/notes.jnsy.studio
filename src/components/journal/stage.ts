import type { Journal } from "@/lib/journal";
import type { UpdateJournal } from "./useJournal";

export type StageProps = { journal: Journal; update: UpdateJournal };
