export function watchCandidateSession(
  read: (signal: AbortSignal) => Promise<void>,
  clear: () => void,
  { keepOnFocus = false }: { keepOnFocus?: boolean } = {},
) {
  let request: AbortController | undefined;
  let pending = false;

  function invalidate() {
    request?.abort();
    pending = false;
    clear();
  }

  function refreshIfVisible() {
    if (document.visibilityState !== "visible") return;
    const controller = new AbortController();
    request = controller;
    pending = true;
    void read(controller.signal).finally(() => {
      if (request === controller) pending = false;
    });
  }

  function revalidate() {
    invalidate();
    refreshIfVisible();
  }

  function focus() {
    if (!keepOnFocus) {
      revalidate();
      return;
    }
    if (pending || document.visibilityState !== "visible") return;
    request?.abort();
    refreshIfVisible();
  }

  function restore(event: PageTransitionEvent) {
    if (event.persisted) revalidate();
  }

  refreshIfVisible();
  document.addEventListener("visibilitychange", revalidate);
  window.addEventListener("focus", focus);
  window.addEventListener("pagehide", invalidate);
  window.addEventListener("pageshow", restore);
  return () => {
    request?.abort();
    document.removeEventListener("visibilitychange", revalidate);
    window.removeEventListener("focus", focus);
    window.removeEventListener("pagehide", invalidate);
    window.removeEventListener("pageshow", restore);
  };
}
