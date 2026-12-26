import "server-only";

import { readRemoteLists, readRemotePlaylist } from "@/server/platform";
import { createPlaylistHandlers } from "./playlist-handlers";

export const playlistHandlers = createPlaylistHandlers({
  readRemoteLists,
  readRemotePlaylist,
});
