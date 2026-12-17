import assert from "node:assert/strict";
import { test } from "node:test";
import { searchPage } from "../../src/server/platform/catalog";
import {
  fromProviderTrack,
  toViewTrack,
  trackId,
} from "../../src/shared/lib/trackContract";

test("canonical track ids preserve QQ case and normalize Kugou hash", () => {
  assert.equal(trackId("netease", "123"), "netease:MTIz");
  assert.equal(trackId("kugou", " AbC "), "kugou:YWJj");
  assert.notEqual(trackId("qq", "aBc"), trackId("qq", "abc"));
});

test("Kugou provider data carries mixSongId and excludes the playlist file id", () => {
  const result = fromProviderTrack("kugou", {
    id: "desktop",
    source: "kugou",
    title: "示例",
    artist: "甲 / 乙",
    album: "",
    coverUrl: null,
    duration: 12.5,
    kugouHash: "ABC",
    kugouMixSongId: "101",
    kugouFileId: "entry-1",
  });
  assert.ok(result);
  assert.equal(result.durationMs, 12500);
  assert.deepEqual(result.providerData, { mixSongId: "101" });
  assert.equal(toViewTrack(result).artist, "甲 / 乙");
  assert.equal(toViewTrack(result).duration, 12.5);
});

test("search cursors are tied to their query and page size", () => {
  const cursor = Buffer.from(
    JSON.stringify({ q: "示例", limit: 20, page: 2 }),
  ).toString("base64url");
  assert.equal(searchPage("示例", 20, cursor), 2);
  assert.throws(() => searchPage("示例", 10, cursor));
  assert.throws(() => searchPage("其他", 20, cursor));
});
