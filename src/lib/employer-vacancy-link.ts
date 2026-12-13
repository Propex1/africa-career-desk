export function employerVacancyLink(input: string): string | undefined {
  const value = input.trim();
  const authority = /^https:\/\/([^/?#]+)(?:[/?#]|$)/i.exec(value)?.[1];
  if (!authority || authority.includes("@") || /[\s\\]/.test(value)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Accept external HTTPS job links without resolving or fetching them. */
export function previewEmployerVacancyLink(input: string): string | undefined {
  const link = employerVacancyLink(input);
  if (!link || link.length > 1800) return undefined;
  const { hostname } = new URL(link);
  if (hostname.length > 253
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname)
    || /\.(?:localhost|local|internal)$/i.test(hostname)) return undefined;
  return link;
}

export function previewEmployerEmail(input: string): string | undefined {
  const value = input.trim().toLowerCase();
  const [local, domain, extra] = value.split("@");
  if (value.length > 254 || !local || local.length > 64 || !domain || extra !== undefined
    || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)
    || local.startsWith(".") || local.endsWith(".") || local.includes("..")
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain)
    || /\.(?:localhost|local|internal)$/.test(domain)) return undefined;
  return value;
}
