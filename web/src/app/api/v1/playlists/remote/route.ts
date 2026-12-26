import { playlistHandlers } from "@/server/account/remote-playlists";

export function GET(request: Request) {
  return playlistHandlers.remote(request);
}
