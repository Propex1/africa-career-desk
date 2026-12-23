"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

const BEEHIIV_ORIGIN = "https://subscribe-forms.beehiiv.com";
const BEEHIIV_FORM_URL = `${BEEHIIV_ORIGIN}/v3/forms/b98884b7-cae6-4cf4-ba4d-b6ede81fec89`;
const EMBED_LOAD_TIMEOUT_MS = 12_000;

export default function BeehiivPromptForm({ onSubmitted }: { onSubmitted: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [loadKey, setLoadKey] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  const submitted = useEffectEvent(onSubmitted);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const iframe = document.createElement("iframe");
    iframe.title = "Africa Career Desk newsletter signup form";
    iframe.style.cssText = "display:block;width:100%;height:200px;border:0;";
    // Keep the frame visible during slow loads and HUMAN verification.
    const timeout = window.setTimeout(() => setStatus("error"), EMBED_LOAD_TIMEOUT_MS);
    const ready = () => { window.clearTimeout(timeout); setStatus("ready"); };
    const send = (type: string) => iframe.contentWindow?.postMessage({ type, payload: { handlesRedirect: false } }, BEEHIIV_ORIGIN);
    const onLoad = () => send("beehiiv:parent-loaded");
    const onError = () => { window.clearTimeout(timeout); setStatus("error"); };
    const resize = () => send("beehiiv:resize");
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== BEEHIIV_ORIGIN || event.source !== iframe.contentWindow || !event.data || typeof event.data !== "object") return;
      const { type, payload } = event.data;
      if (type === "beehiiv:child-loaded") { ready(); send("beehiiv:parent-loaded"); }
      if (type === "beehiiv:styles" || type === "beehiiv:challenge") {
        ready();
        const height = Number.parseFloat(String(payload?.height ?? ""));
        if (Number.isFinite(height) && height > 0) iframe.style.height = Math.min(2000, Math.max(type === "beehiiv:challenge" ? 400 : 120, height)) + "px";
      }
      if (type === "beehiiv:challenge-resolved") resize();
      // These signals acknowledge a form submission, not double opt-in.
      if (type === "beehiiv:submitted" || type === "beehiiv:success-toast") submitted();
    };
    iframe.addEventListener("load", onLoad);
    iframe.addEventListener("error", onError);
    window.addEventListener("message", handleMessage);
    window.addEventListener("resize", resize);
    iframe.src = `${BEEHIIV_FORM_URL}?layout=slim`;
    host.appendChild(iframe);
    return () => {
      window.clearTimeout(timeout);
      iframe.removeEventListener("load", onLoad);
      iframe.removeEventListener("error", onError);
      window.removeEventListener("message", handleMessage);
      window.removeEventListener("resize", resize);
      iframe.remove();
    };
  }, [loadKey]);

  return <>
    {status === "loading" && <p role="status" className="m-0 py-2 text-center text-[13px] text-acd-muted">Loading secure signup…</p>}
    {status === "error" && (
      <div role="status" className="mb-3 rounded-lg bg-acd-green-pale p-4 text-center text-[14px] text-acd-muted">
        <p className="m-0">Having trouble loading the form? Open the secure signup page or retry here.</p>
        <div className="mt-3 flex flex-wrap justify-center gap-4">
          <a className="font-semibold underline" href={BEEHIIV_FORM_URL} target="_blank" rel="noopener noreferrer">Open signup form directly</a>
          <button type="button" className="underline" onClick={() => { setStatus("loading"); setLoadKey(current => current + 1); }}>Retry signup</button>
        </div>
      </div>
    )}
    <div ref={hostRef} className="w-full" />
  </>;
}
