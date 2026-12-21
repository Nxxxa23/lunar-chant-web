import { getPlaylists } from "@/server/account/library";

export function GET(request: Request) {
  return getPlaylists(request);
}
