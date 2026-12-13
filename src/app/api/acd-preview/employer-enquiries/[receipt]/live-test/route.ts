import { sendPreviewEmployerLiveTest } from "@/lib/preview-employer-intake";
import { EmployerSubmissionError } from "../../../../../../../tools/acd/backend/preview-employer-submissions";

const reply = (data: object, status: number) => Response.json(data, {
  status,
  headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" },
});

export async function POST(request: Request, { params }: { params: Promise<{ receipt: string }> }) {
  if (new URL(request.url).search) return reply({}, 400);
  try {
    const { receipt } = await params;
    return reply(await sendPreviewEmployerLiveTest(request, receipt), 200);
  } catch (error) {
    if (error instanceof EmployerSubmissionError) return reply({}, error.status);
    if ((error as { code?: string } | null)?.code === "P0429") return reply({}, 429);
    return reply({}, 503);
  }
}
