import { submitPreviewEmployerEnquiry } from "@/lib/preview-employer-intake";
import { EmployerSubmissionError } from "../../../../../tools/acd/backend/preview-employer-submissions";

export const maxDuration = 60;

const reply = (data: object, status: number) => Response.json(data, {
  status,
  headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" },
});

class InvalidSubmission extends Error {
  constructor(readonly status: number) { super(); }
}

async function readSubmission(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !request.body) {
    throw new InvalidSubmission(400);
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16_384) {
        await reader.cancel();
        throw new InvalidSubmission(413);
      }
      body += decoder.decode(value, { stream: true });
    }
    const parsed: unknown = JSON.parse(body + decoder.decode());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new InvalidSubmission(400);
    return parsed;
  } catch (error) {
    throw error instanceof InvalidSubmission ? error : new InvalidSubmission(400);
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    await submitPreviewEmployerEnquiry(request, () => readSubmission(request));
    return reply({ accepted: true }, 200);
  } catch (error) {
    if (error instanceof InvalidSubmission || error instanceof EmployerSubmissionError) return reply({}, error.status);
    if ((error as { code?: string } | null)?.code === "23505") return reply({}, 409);
    return reply({}, 503);
  }
}
