import { getPlaylist } from "@/server/account/library";
import { playlistHandlers } from "@/server/account/remote-playlists";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return getPlaylist(request, (await params).id);
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return playlistHandlers.remove(request, (await params).id);
}
