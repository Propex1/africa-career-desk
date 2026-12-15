export function normalizeText(value?: string): string {
  return (value ?? "").toLowerCase().replace(/&amp;/g, "and").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

export function normalizeUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith("utm_") || key === "source") url.searchParams.delete(key);
    }
    return url.toString().replace(/\/$/, "");
  } catch { return undefined; }
}

/** An identity key for a provider's exact vacancy. Keep the observed URLs for links and source proof. */
export function atsRequisitionUrlKey(value?: string): string | undefined {
  if (!value || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.username || url.password) return;

  if (/^[a-z0-9-]+\.applytojob\.com$/.test(url.hostname)) {
    const match = /^\/apply\/([A-Za-z0-9]{6,32})(?:\/[A-Za-z0-9_-]+)?\/?$/.exec(url.pathname);
    if (match) return url.origin + "/apply/" + match[1];
  }

  if (url.hostname === "apply.workable.com") {
    const posting = /^\/([a-z0-9-]+)\/j\/([\w-]+)(?:\/apply)?\/?$/.exec(url.pathname);
    const markdown = /^\/([a-z0-9-]+)\/jobs\/view\/([\w-]+)\.md$/.exec(url.pathname);
    const match = posting ?? markdown;
    if (match) return url.origin + "/" + match[1] + "/j/" + match[2];
  }

  if (url.hostname === "boards.greenhouse.io" || url.hostname === "job-boards.greenhouse.io"
      || url.hostname === "boards-api.greenhouse.io") {
    const path = url.hostname === "boards-api.greenhouse.io"
      ? /^\/v1\/boards\/([a-z0-9_-]+)\/jobs\/(\d+)\/?$/
      : /^\/([a-z0-9_-]+)\/jobs\/(\d+)\/?$/;
    const match = path.exec(url.pathname);
    if (match) return "https://job-boards.greenhouse.io/" + match[1] + "/jobs/" + match[2];
  }
}

export function duplicateKey(employerId: string, title: string, location?: string): string {
  return [employerId, normalizeText(title), normalizeText(location)].join("|");
}
