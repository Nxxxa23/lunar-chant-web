import { getPlaylists, createPlaylist } from "@/server/account/library";

export function GET(request: Request) {
  return getPlaylists(request);
}

export function POST(request: Request) {
  return createPlaylist(request);
}
