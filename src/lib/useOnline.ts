import { useEffect, useState } from "react";

/** True on the server render, then follows the browser's online/offline state. */
export function useOnline(): boolean {
  // Start true so the server and first client render match; the effect corrects it.
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
