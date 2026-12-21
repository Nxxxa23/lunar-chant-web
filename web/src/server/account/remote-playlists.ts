import "server-only";

import {
  createPlaylist,
  deletePlaylist,
  readFavorites,
  readPlaylists,
  setFavorite,
  setMembership,
} from "@/server/platform";
import { findFavoritePlaylist } from "@/server/platform/playlists";
import { createPlaylistHandlers } from "./playlist-handlers";

export const playlistHandlers = createPlaylistHandlers({
  createPlaylist,
  deletePlaylist,
  readFavorites,
  readPlaylists,
  setFavorite,
  setMembership,
  findFavoritePlaylist,
});
