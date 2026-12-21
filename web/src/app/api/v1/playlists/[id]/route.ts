import { getPlaylist } from "@/server/account/library";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return getPlaylist(request, (await params).id);
}
