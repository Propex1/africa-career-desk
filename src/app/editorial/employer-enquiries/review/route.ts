import { closePreviewEmployerEnquiry, retryPreviewEmployerMail } from "@/lib/preview-employer-intake";

const path = "/editorial/employer-enquiries/";
const privateHeaders = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const empty = (status: number) => new Response(null, { status, headers: privateHeaders });

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded"
    || !request.body || Number(request.headers.get("content-length")) > 512) return empty(400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 512) {
        await reader.cancel();
        return empty(400);
      }
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    return empty(400);
  } finally {
    reader.releaseLock();
  }
  const fields = new URLSearchParams(body + decoder.decode());
  const receipt = fields.get("receipt") ?? "";
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(receipt)) return empty(400);
  const operation = fields.get("operation");
  const handler = operation === "close" ? closePreviewEmployerEnquiry : operation === "retry" ? retryPreviewEmployerMail : null;
  if (!handler) return empty(400);
  try {
    if (!await handler(receipt)) return empty(404);
    const location = fields.get("reviewed") === "yes" ? path + "?status=reviewed" : path;
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: location } });
  } catch {
    return empty(503);
  }
}
