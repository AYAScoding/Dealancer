import { useCallback, useEffect, useRef } from "react";
import { canPoll } from "./messaging";

export default function usePolling(load, delay, enabled = true) {
  const wake = useRef(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer;
    let busy = false;
    let queued = false;
    let failures = 0;
    async function run(requested = false) {
      clearTimeout(timer);
      if (controller.signal.aborted || !canPoll()) return;
      if (busy) {
        queued ||= requested;
        return;
      }
      busy = true;
      try {
        await load(controller.signal);
        failures = 0;
      } catch {
        failures = Math.min(failures + 1, 3);
      } finally {
        busy = false;
        if (!controller.signal.aborted && canPoll()) {
          timer = setTimeout(run, queued ? 0 : delay * 2 ** failures);
          queued = false;
        }
      }
    }
    function resume() { void run(true); }
    wake.current = resume;
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    void run();
    return () => {
      controller.abort();
      clearTimeout(timer);
      wake.current = null;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  }, [load, delay, enabled]);
  return useCallback(() => wake.current?.(), []);
}
