import { playlistHandlers } from "@/server/account/remote-playlists";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string; trackId: string }> },
) {
  const { id, trackId } = await params;
  return playlistHandlers.membership(request, id, trackId);
}
