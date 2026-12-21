import { putLibraryTrack } from "@/server/account/library";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ trackId: string }> },
) {
  return putLibraryTrack(request, (await params).trackId);
}
