const key = "acd:pending-bookmark";

type BookmarkIntent = { id: string; slug: string; title: string; requestKey: string };

export function rememberBookmark(intent: Omit<BookmarkIntent, "requestKey">) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...intent, requestKey: crypto.randomUUID() }));
  } catch {
    return false;
  }
  return true;
}

export function pendingBookmark(): BookmarkIntent | null {
  try {
    const intent = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof intent?.id === "string" && typeof intent?.title === "string" &&
      typeof intent?.slug === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(intent.slug) &&
      typeof intent.requestKey === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(intent.requestKey)) return intent;
  } catch {
    // Storage may be disabled.
  }
  return null;
}

export function clearBookmark(intent: BookmarkIntent) {
  if (pendingBookmark()?.requestKey !== intent.requestKey) return;
  discardBookmark();
}

export function discardBookmark() {
  try { sessionStorage.removeItem(key); } catch {}
}

export function candidateDestination() {
  const intent = pendingBookmark();
  return intent ? `/jobs/${intent.slug}/` : "/";
}
