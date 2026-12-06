export function watchCandidateSession(
  read: (signal: AbortSignal) => Promise<void>,
  clear: () => void,
) {
  let request: AbortController | undefined;

  function invalidate() {
    request?.abort();
    clear();
  }

  function refreshIfVisible() {
    if (document.visibilityState !== "visible") return;
    request = new AbortController();
    void read(request.signal);
  }

  function revalidate() {
    invalidate();
    refreshIfVisible();
  }

  function restore(event: PageTransitionEvent) {
    if (event.persisted) revalidate();
  }

  refreshIfVisible();
  document.addEventListener("visibilitychange", revalidate);
  window.addEventListener("focus", revalidate);
  window.addEventListener("pagehide", invalidate);
  window.addEventListener("pageshow", restore);
  return () => {
    request?.abort();
    document.removeEventListener("visibilitychange", revalidate);
    window.removeEventListener("focus", revalidate);
    window.removeEventListener("pagehide", invalidate);
    window.removeEventListener("pageshow", restore);
  };
}
