import { getPlaylists } from "@/server/account/library";
import { playlistHandlers } from "@/server/account/remote-playlists";

export function GET(request: Request) {
  return getPlaylists(request);
}

export function POST(request: Request) {
  return playlistHandlers.create(request);
}
