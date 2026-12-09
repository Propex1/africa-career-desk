"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ReleaseFeatures } from "@/components/ReleaseFeatures";
import type { Opportunity } from "@/types";
import { setupDestination } from "./onboarding/paths";
import { rememberBookmark } from "./bookmark-intent";
import type { JobsBoardMatches, JobState } from "./model";
import { watchCandidateSession } from "./watch-candidate-session";
import "./board-bookmarks.css";

type Access = "guest" | "setup" | "candidate";
type Role = Pick<Opportunity, "id" | "slug" | "title">;

export function useBoardBookmarks() {
  const { candidate } = useContext(ReleaseFeatures);
  const [access, setAccess] = useState<Access | null>(null);
  const [setupNext, setSetupNext] = useState<string>();
  const [matches, setMatches] = useState<JobsBoardMatches | null | undefined>();
  const [selected, setSelected] = useState<Role | null>(null);
  const [states, setStates] = useState<Record<string, JobState> | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const sessionSignal = useRef<AbortSignal>(null);
  const inFlight = useRef(false);
  const retry = useRef(new Map<string, { state: JobState; key: string }>());

  useEffect(() => {
    if (!candidate) return;
    async function read(signal: AbortSignal) {
      sessionSignal.current = signal;
      const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), cache: "no-store" } as const;
      async function readPrivate<T>(path: string): Promise<T | null> {
        const response = await fetch(path, options);
        return response.ok ? await response.json() as T : null;
      }
      try {
        const response = await fetch("/account/session/", options);
        if (!response.ok) return;
        const { state, next } = await response.json();
        if (signal.aborted) return;
        if (state === "guest" || state === "setup") {
          setSetupNext(state === "setup" ? setupDestination(next) : undefined);
          setAccess(state);
          return;
        }
        if (state !== "candidate") return;
        setAccess("candidate");
        await Promise.all([
          readPrivate<JobsBoardMatches>("/account/action/for-you/").catch(() => null).then(feed => {
            if (!signal.aborted) setMatches(feed);
          }),
          readPrivate<Record<string, JobState>>("/account/action/my-jobs/?view=states").catch(() => null).then(tracked => {
            if (!signal.aborted) setStates(tracked);
          }),
        ]);
      } catch {
        // The public board remains available when the session cannot be verified.
      }
    }
    return watchCandidateSession(read, () => {
      setAccess(null);
      setSetupNext(undefined);
      setMatches(undefined);
      setStates(null);
      setSelected(null);
      setWaiting(null);
      setNotice("");
      inFlight.current = false;
      retry.current.clear();
    });
  }, [candidate]);

  async function toggle(role: Role) {
    if (access !== "candidate") {
      setSelected(role);
      return;
    }
    const session = sessionSignal.current;
    if (!states || !session || session.aborted || inFlight.current) return;
    const signal = AbortSignal.any([session, AbortSignal.timeout(10_000)]);
    inFlight.current = true;
    setWaiting(role.id);
    setNotice("");
    try {
      let attempt = retry.current.get(role.id);
      if (!attempt) {
        const response = await fetch(`/account/action/my-jobs/?id=${encodeURIComponent(role.id)}`, {
          cache: "no-store", signal,
        });
        if (!response.ok) throw new Error();
        const state = await response.json() as JobState;
        if (signal.aborted) return;
        const saved = !states[role.id]?.saved;
        if (state.archived || state.saved === saved) {
          setStates(previous => previous && { ...previous, [role.id]: state });
          setNotice(state.archived ? "This role is archived in My Jobs." : "My Jobs is already up to date.");
          return;
        }
        attempt = { state: { ...state, saved }, key: crypto.randomUUID() };
        retry.current.set(role.id, attempt);
      }
      const response = await fetch("/account/action/my-jobs/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opportunityId: role.id, state: attempt.state, requestKey: attempt.key }),
        signal,
      });
      if (!response.ok) throw new Error();
      const state = await response.json() as JobState;
      if (session.aborted) return;
      window.dispatchEvent(new Event("acd:tracked-jobs-updated"));
      setStates(previous => previous && { ...previous, [role.id]: state });
      retry.current.delete(role.id);
      setNotice(state.saved ? "Role saved to My Jobs." : "Role removed from saved jobs.");
    } catch {
      if (!session.aborted) setNotice("The bookmark change wasn’t confirmed. Try again.");
    } finally {
      if (!session.aborted) {
        inFlight.current = false;
        setWaiting(null);
      }
    }
  }

  return { access, setupNext, matches, selected, states, waiting, notice, toggle, dismiss: () => setSelected(null) };
}

export function BoardBookmarkPrompt({ role, setupNext, onClose }: { role: Role; setupNext?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  function proceed(path: string) {
    if (!rememberBookmark({ id: role.id, slug: role.slug, title: role.title })) {
      setStorageError(true);
      return;
    }
    dialog.current?.close();
    router.push(path);
  }

  return <dialog className="board-bookmark-dialog" ref={dialog} aria-labelledby="board-bookmark-title"
    onClose={event => { if (!event.currentTarget.open) onClose(); }}>
    <button type="button" className="board-bookmark-close" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
    <h2 id="board-bookmark-title">{setupNext ? "Finish setting up to save roles" : "Save this role for later"}</h2>
    <p>{setupNext
      ? `Finish setting up your account and we’ll save “${role.title}” when you’re done.`
      : `Create a free account to save “${role.title}”, see jobs matched to your interests and choose job alerts. You can still browse and apply without an account.`}</p>
    {storageError && <p role="alert">This browser couldn’t keep the bookmark. You can still save the role after setting up your account.</p>}
    <div className="board-bookmark-actions">
      <button type="button" className="board-bookmark-primary" onClick={() => proceed(setupNext ?? "/account/start/?mode=signup")}>
        {setupNext ? "Continue setup" : "Create free account"}
      </button>
      {!setupNext && <button type="button" className="board-bookmark-secondary" onClick={() => proceed("/account/start/?mode=login")}>Log in</button>}
      <button type="button" className="board-bookmark-dismiss" onClick={() => dialog.current?.close()}>Not now</button>
    </div>
  </dialog>;
}
