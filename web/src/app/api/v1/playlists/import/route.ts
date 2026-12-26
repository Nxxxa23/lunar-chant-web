import { playlistHandlers } from "@/server/account/remote-playlists";

export function POST(request: Request) {
  return playlistHandlers.import(request);
}
