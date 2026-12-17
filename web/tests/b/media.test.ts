import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkRange,
  createMediaTicket,
  getMediaTicket,
  mediaTarget,
  streamMedia,
} from "../../src/server/music/media";

const session = {
  sessionToken: "sample-session",
  accountId: "sample-account",
  revision: 2,
};
const createSample = () =>
  createMediaTicket(session, "netease:MTIz", "netease", {
    url: "https://m8.music.126.net/sample.mp3",
    headers: {},
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    durationMs: 27_000,
  })
    .mediaUrl.split("/")
    .at(-1)!;

test("media ticket is bound to the account revision and session", () => {
  const id = createSample();
  assert.equal(getMediaTicket(id, session).trackId, "netease:MTIz");
  assert.throws(() => getMediaTicket(id, { ...session, revision: 3 }));
  assert.throws(() =>
    getMediaTicket(id, { ...session, sessionToken: "another-session" }),
  );
  assert.throws(() => getMediaTicket("expired", session));
});

test("validates CDN hosts and single byte ranges", () => {
  assert.equal(
    mediaTarget("http://m8.music.126.net/song", "netease").protocol,
    "https:",
  );
  assert.throws(() =>
    mediaTarget("https://music.126.net.example.org/a", "netease"),
  );
  assert.throws(() => mediaTarget("https://127.0.0.1/a", "netease"));
  assert.equal(checkRange("bytes=-64"), "bytes=-64");
  assert.equal(checkRange("bytes=20-"), "bytes=20-");
  assert.throws(() => checkRange("bytes=0-5,20-50"));
  assert.throws(() => checkRange("bytes=20-1"));
});

test("forwards range and keeps the partial content headers", async (t) => {
  const ticket = getMediaTicket(createSample(), session);
  t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("Range"), "bytes=0-2");
    return new Response("abc", {
      status: 206,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Range": "bytes 0-2/10",
        "Accept-Ranges": "bytes",
      },
    });
  });
  const response = await streamMedia(
    ticket,
    "bytes=0-2",
    new AbortController().signal,
    "req-test",
  );
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Range"), "bytes 0-2/10");
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(await response.text(), "abc");
});
