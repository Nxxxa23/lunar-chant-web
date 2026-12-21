import "server-only";

import type { HistoryEvent, HistorySummary, Track } from "@/shared/contracts";
import { internalRequest, requireActiveAccount } from "./client";
import { accountResponse, asRecord, invalidRequest, jsonObject } from "./http";
import { checkedTrack } from "./library";

type HistoryPage = {
  items: { track: Track; playedAt: string }[];
  nextCursor: string | null;
};
type SavedEvent = {
  eventId: string;
  listenedMs: number;
  counted: boolean;
  seq: number;
};

const eventIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const timestampPattern =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,3}))?Z$/;

function playedAt(value: unknown): string {
  const match = typeof value === "string" ? timestampPattern.exec(value) : null;
  if (!match || match[1].startsWith("0000")) throw invalidRequest();
  const canonical = `${match[1]}.${(match[2] ?? "").padEnd(3, "0")}Z`;
  const date = new Date(canonical);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== canonical)
    throw invalidRequest();
  return canonical;
}

function queryParameter(request: Request, key: string): string | undefined {
  const values = new URL(request.url).searchParams.getAll(key);
  if (values.length > 1) throw invalidRequest();
  return values[0];
}

async function historyRequest<T>(
  request: Request,
  path: string,
  json?: HistoryEvent,
) {
  const account = await requireActiveAccount(request);
  const data = await internalRequest<T>(path, {
    method: json === undefined ? "GET" : "PUT",
    account,
    sessionToken: account.sessionToken,
    requestId: account.requestId,
    json,
  });
  return Response.json(data);
}

export function getHistory(request: Request) {
  return accountResponse(request, () => {
    const cursor = queryParameter(request, "cursor");
    const limit = queryParameter(request, "limit");
    const query = new URLSearchParams();
    if (cursor !== undefined) {
      if (!/^[A-Za-z0-9_-]{1,82}$/.test(cursor)) throw invalidRequest();
      query.set("cursor", cursor);
    }
    if (limit !== undefined) {
      if (!/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > 500)
        throw invalidRequest();
      query.set("limit", limit);
    }
    return historyRequest<HistoryPage>(
      request,
      query.size ? `/history?${query}` : "/history",
    );
  });
}

export function getHistorySummary(request: Request) {
  return accountResponse(request, () => {
    const tz = queryParameter(request, "tz");
    if (!tz || tz.length > 255) throw invalidRequest();
    const query = new URLSearchParams({ tz });
    return historyRequest<HistorySummary>(request, `/history/summary?${query}`);
  });
}

export function putHistoryEvent(request: Request, eventId: string) {
  return accountResponse(request, async () => {
    if (!eventIdPattern.test(eventId)) throw invalidRequest();
    const body = await jsonObject(request);
    const id = asRecord(body.track)?.id;
    if (typeof id !== "string") throw invalidRequest();
    const { listenedMs, seq } = body;
    if (
      typeof listenedMs !== "number" ||
      !Number.isSafeInteger(listenedMs) ||
      listenedMs < 0 ||
      typeof seq !== "number" ||
      !Number.isInteger(seq) ||
      seq < 0 ||
      seq > 2_147_483_647 ||
      (seq === 0 && listenedMs !== 0)
    )
      throw invalidRequest();

    return historyRequest<SavedEvent>(
      request,
      `/history/events/${eventId.toLowerCase()}`,
      {
        track: checkedTrack(id, body.track),
        playedAt: playedAt(body.playedAt),
        listenedMs,
        seq,
      },
    );
  });
}
