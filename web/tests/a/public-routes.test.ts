import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test } from "node:test";

const routeRequire = createRequire(__filename);
const marker = routeRequire.resolve("server-only");
routeRequire.cache[marker] ??= Object.assign(new Module(marker), {
  loaded: true,
});

// Tables 6-1 and 6-3, with the Next.js segment names used by A.
const publicRoutes = {
  session: ["GET", "DELETE"],
  "auth/register": ["POST"],
  "auth/login": ["POST"],
  "session/accounts/[id]": ["DELETE"],
  "auth/attempts": ["POST"],
  "auth/attempts/[id]": ["DELETE"],
  "auth/attempts/[id]/poll": ["POST"],
  "auth/attempts/[id]/challenge": ["POST"],
  "auth/attempts/[id]/verify": ["POST"],
  playlists: ["GET", "POST"],
  "playlists/[id]": ["GET", "DELETE", "PATCH"],
  "playlists/import": ["POST"],
  "playlists/remote": ["GET"],
  "playlists/[id]/members": ["POST"],
  "playlists/[id]/members/[memberId]": ["DELETE"],
  favorites: ["GET"],
  "favorites/[trackId]": ["PUT"],
  "me/search-history": ["GET", "POST", "DELETE"],
  "music/search": ["GET"],
  "music/recommendations": ["GET"],
  history: ["GET"],
  "history/summary": ["GET"],
  "history/events/[eventId]": ["PUT"],
  "me/profile/import": ["POST"],
  "me/profile": ["GET", "PATCH"],
  "me/settings": ["GET", "PUT"],
  "me/assets/[segment]": ["GET", "POST"],
};

test("public route modules load with the real B adapters and export the documented methods", () => {
  for (const [path, methods] of Object.entries(publicRoutes)) {
    const handlers = routeRequire(
      `../../src/app/api/v1/${path}/route`,
    ) as Record<string, unknown>;
    const actual = Object.keys(handlers).filter((key) =>
      /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(key),
    );
    assert.deepEqual(actual.sort(), methods.toSorted(), `/api/v1/${path}`);
    for (const method of methods) {
      assert.equal(
        typeof handlers[method],
        "function",
        `${method} /api/v1/${path}`,
      );
    }
  }
});
