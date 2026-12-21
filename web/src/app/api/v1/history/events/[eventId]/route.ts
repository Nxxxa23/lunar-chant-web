import { putHistoryEvent } from "@/server/account/history";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  return putHistoryEvent(request, (await params).eventId);
}
