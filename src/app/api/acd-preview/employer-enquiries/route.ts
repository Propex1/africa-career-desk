import { submitPreviewEmployerEnquiry } from "@/lib/preview-employer-intake";
import { candidateErrorStatus } from "../../../../../tools/acd/backend/candidate-http";
import type { EmployerEnquiry } from "../../../../../tools/acd/backend/employer-enquiries";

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
    return parsed as { requestKey: string; enquiry: EmployerEnquiry };
  } catch (error) {
    throw error instanceof InvalidSubmission ? error : new InvalidSubmission(400);
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    const result = await submitPreviewEmployerEnquiry(() => readSubmission(request));
    return result ? reply(result, 200) : reply({}, 404);
  } catch (error) {
    if (error instanceof InvalidSubmission) return reply({}, error.status);
    const status = candidateErrorStatus(error);
    if (error instanceof Error && error.message === "Invalid employer enquiry") return reply({}, 400);
    return reply({}, status === 500 ? 503 : status);
  }
}
