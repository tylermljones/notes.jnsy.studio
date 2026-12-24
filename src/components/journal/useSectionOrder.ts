import { useEffect, useState } from "react";
import { orderStages, STAGES, type StageId } from "@/lib/journal";

const KEY = "section-order";

/** One order for every journal. It's how you like to work, so it stays on this device and out of the journals (and sync). */
export function useSectionOrder() {
  const [order, setOrder] = useState(STAGES);
  useEffect(() => {
    try {
      setOrder(orderStages(JSON.parse(localStorage.getItem(KEY) ?? "[]")));
    } catch {
      // Unreadable or blocked storage just means the default order.
    }
  }, []);
  const save = (ids: StageId[]) => {
    setOrder(orderStages(ids));
    try {
      localStorage.setItem(KEY, JSON.stringify(ids));
    } catch {
      // Not saving is fine; the change still works for this visit.
    }
  };
  return [order, save] as const;
}
