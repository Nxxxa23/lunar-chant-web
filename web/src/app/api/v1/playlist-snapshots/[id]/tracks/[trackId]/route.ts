import { putSnapshotTrack } from "@/server/account/library";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string; trackId: string }> },
) {
  const { id, trackId } = await params;
  return putSnapshotTrack(request, id, trackId);
}
