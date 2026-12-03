import { localReleaseService } from "@/lib/local-release-session";

const reply = (payload: object, status: number) => Response.json(payload, {
  status,
  headers: { "Cache-Control": "private, no-store" },
});

export async function POST(request: Request) {
  const service = await localReleaseService("editor");
  if (!service) return reply({ error: "unavailable" }, 404);

  const key = request.headers.get("idempotency-key");
  if (!key || !/^[0-9a-f-]{36}$/i.test(key)) return reply({ error: "invalid-request" }, 400);

  let command: Record<string, unknown>;
  try {
    const body = await request.text();
    if (body.length > 12_000) return reply({ error: "invalid-request" }, 400);
    command = JSON.parse(body);
  } catch {
    return reply({ error: "invalid-request" }, 400);
  }
  if (!command || typeof command.caseId !== "string" || !/^[A-Za-z0-9:_-]{1,160}$/.test(command.caseId)
    || !["accept", "reject", "request-evidence"].includes(String(command.action))) {
    return reply({ error: "invalid-request" }, 400);
  }

  const { caseId, proposalId, sourceRevision, evidenceRevision, recordRevision, proposalSetRevision,
    previousDecisionId, action, eligibility, reason, legalReviewAcknowledged } = command;
  try {
    const response = await service(`cases/${encodeURIComponent(caseId)}/reviews`, {
      method: "POST",
      body: JSON.stringify({ caseId, proposalId, sourceRevision, evidenceRevision, recordRevision,
        proposalSetRevision, previousDecisionId, action, eligibility, reason, legalReviewAcknowledged }),
      headers: { "Idempotency-Key": key },
    });
    if (response.status === 403) return reply({ error: "unavailable" }, 403);
    const result = await response.json();
    if ((response.status === 200 || response.status === 201) && typeof result.decisionId === "string") {
      return reply({ decisionId: result.decisionId }, response.status);
    }
    if (response.status === 409 && ["refresh-case", "idempotency-conflict"].includes(result.error)) {
      return reply({ error: result.error }, 409);
    }
    if (response.status === 400) return reply({ error: "invalid-review" }, 400);
    if (response.status === 404) return reply({ error: "unavailable" }, 404);
    return reply({ error: "service-error" }, 502);
  } catch {
    return reply({ error: "service-error" }, 502);
  }
}
