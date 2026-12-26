import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
  session: {
    accounts: [
      {
        provider: "netease" as const,
        id: "11",
        credentialVersion: "1",
        authorizationStatus: "AUTHORIZED" as const,
      },
    ],
  },
};
process.env.APP_INTERNAL_TOKEN = "media-ticket-test-key";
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
  assert.throws(() =>
    getMediaTicket(id, { ...session, session: { accounts: [] } }),
  );
  const binding = session.session.accounts[0];
  assert.throws(() =>
    getMediaTicket(id, {
      ...session,
      session: { accounts: [{ ...binding, credentialVersion: "2" }] },
    }),
  );
  assert.throws(() =>
    getMediaTicket(id, {
      ...session,
      session: { accounts: [{ ...binding, id: "22" }] },
    }),
  );
  assert.equal(
    getMediaTicket(id, {
      ...session,
      session: {
        accounts: [binding, { ...binding, id: "22", provider: "kugou" }],
      },
    }).trackId,
    "netease:MTIz",
  );
  const tampered = (id[0] === "A" ? "B" : "A") + id.slice(1);
  assert.throws(() => getMediaTicket(tampered, session), {
    code: "SOURCE_EXPIRED",
  });
});

test("another process can read an audio ticket with the same configuration", () => {
  const script = `
    const { getMediaTicket } = require('./src/server/music/media.ts');
    const ticket = getMediaTicket(process.argv[1], ${JSON.stringify(session)});
    process.stdout.write(ticket.trackId);
  `;
  assert.equal(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "-e", script, "--", createSample()],
      { encoding: "utf8" },
    ),
    "netease:MTIz",
  );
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
  for (const url of [
    "http://fs.youthandroid.kugou.com.example.org/song",
    "http://fs.youthandroid.kugou.com:8080/song",
    "http://user@fs.youthandroid.kugou.com/song",
    "ftp://fs.youthandroid.kugou.com/song",
  ]) {
    assert.throws(() => mediaTarget(url, "kugou"), {
      code: "INVALID_MEDIA_SOURCE",
    });
  }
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

test("reports failures after a platform has returned an audio URL", async (t) => {
  const ticket = getMediaTicket(createSample(), session);
  let upstreamStatus = 403;
  const upstream = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: upstreamStatus }),
  );
  const stream = () =>
    streamMedia(ticket, "bytes=0-0", new AbortController().signal, "req-test");
  await assert.rejects(stream(), { code: "MEDIA_ACCESS_DENIED", status: 502 });
  upstreamStatus = 404;
  await assert.rejects(stream(), { code: "MEDIA_NOT_FOUND", status: 404 });
  upstreamStatus = 410;
  await assert.rejects(stream(), { code: "SOURCE_EXPIRED", status: 410 });
  upstream.mock.mockImplementationOnce(async () => {
    throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
  });
  await assert.rejects(stream(), { code: "MEDIA_DNS_FAILED", status: 502 });
});

function kugouTicket(primary: string, backup: string) {
  const account = {
    ...session,
    session: {
      accounts: [
        { ...session.session.accounts[0], provider: "kugou" as const },
      ],
    },
  };
  const id = createMediaTicket(account, "kugou:c2FtcGxl", "kugou", {
    url: primary,
    backupUrls: ["https://127.0.0.1/audio", primary, backup],
    headers: {},
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    durationMs: 1000,
  })
    .mediaUrl.split("/")
    .at(-1)!;
  const ticket = getMediaTicket(id, account);
  assert.deepEqual(ticket.source.backupUrls, [backup]);
  return ticket;
}

test("preserves Kugou HTTP audio URLs through ticketing, failover and redirects", async (t) => {
  const primary = "http://fs.youthandroid2.kugou.com/song.mp3?part=1";
  const backup = "http://fs.youthandroid.kugou.com/song.mp3?part=1";
  const ticket = kugouTicket(primary, backup);
  assert.equal(ticket.source.url, primary);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    requests.push(url.href);
    assert.equal(new Headers(init.headers).get("Range"), "bytes=0-2");
    if (url.href === primary) throw new TypeError("fetch failed");
    if (url.href === backup) {
      return new Response(null, {
        status: 302,
        headers: { Location: "/audio.mp3" },
      });
    }
    return new Response("abc", {
      status: 206,
      headers: { "Content-Type": "audio/mpeg" },
    });
  });
  const response = await streamMedia(
    ticket,
    "bytes=0-2",
    new AbortController().signal,
    "req-test",
  );
  assert.equal(response.status, 206);
  assert.equal(await response.text(), "abc");
  assert.deepEqual(requests, [
    primary,
    backup,
    "http://fs.youthandroid.kugou.com/audio.mp3",
  ]);
});

test("tries a validated platform backup when the primary fails certificate validation", async (t) => {
  const primary = "https://first.kugou.com/song.mp3";
  const backup = "https://backup.kugou.com/song.mp3";
  const ticket = kugouTicket(primary, backup);
  const upstream = t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL) => {
      assert.ok(url instanceof URL);
      assert.equal(url.protocol, "https:");
      return new Response("data", {
        headers: { "Content-Type": "audio/mpeg" },
      });
    },
  );
  upstream.mock.mockImplementationOnce(async () => {
    throw new TypeError("fetch failed", {
      cause: { code: "ERR_TLS_CERT_ALTNAME_INVALID" },
    });
  });
  const response = await streamMedia(
    ticket,
    "bytes=0-0",
    new AbortController().signal,
    "req-test",
  );
  assert.equal(await response.text(), "data");
  assert.deepEqual(
    upstream.mock.calls.map((call) => String(call.arguments[0])),
    [primary, backup],
  );

  upstream.mock.mockImplementationOnce(
    async () => new Response(null, { status: 403 }),
  );
  await assert.rejects(
    streamMedia(ticket, null, new AbortController().signal, "req-test"),
    { code: "MEDIA_ACCESS_DENIED" },
  );
  assert.equal(upstream.mock.callCount(), 3);
});
