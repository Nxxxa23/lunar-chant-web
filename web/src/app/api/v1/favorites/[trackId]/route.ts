import { playlistHandlers } from "@/server/account/remote-playlists";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ trackId: string }> },
) {
  return playlistHandlers.favorite(request, (await params).trackId);
}
