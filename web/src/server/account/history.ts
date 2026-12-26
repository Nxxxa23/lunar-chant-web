import "server-only";

import type { HistoryPage, HistorySummary } from "@/shared/contracts";
import {
  internalRequest,
  requireSiteSession,
  type SiteSession,
} from "./client";
import {
  AccountHttpError,
  accountResponse,
  asRecord,
  invalidRequest,
  jsonObject,
} from "./http";
import { checkedTrack } from "./library";
import { getMediaTicket } from "@/server/music/media";
import { PlatformError } from "@/server/platform/request";
import { isDiscoveryProvider } from "@/shared/lib/musicProvider";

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

async function historyRequest<T>(request: Request, path: string) {
  const account = await requireSiteSession(request);
  const data = await internalRequest<T>(path, {
    method: "GET",
    account,
    sessionToken: account.sessionToken,
    requestId: account.requestId,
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
    const provider = queryParameter(request, "provider") ?? "netease";
    if (!isDiscoveryProvider(provider)) throw invalidRequest();
    const query = new URLSearchParams({ tz, provider });
    return historyRequest<HistorySummary>(request, `/history/summary?${query}`);
  });
}

function initialBinding(
  account: SiteSession,
  mediaUrl: unknown,
  trackId: string,
) {
  const prefix = "/api/v1/media/audio/";
  if (typeof mediaUrl !== "string" || !mediaUrl.startsWith(prefix))
    throw invalidRequest();
  try {
    const ticket = getMediaTicket(mediaUrl.slice(prefix.length), account);
    if (
      ticket.trackId !== trackId ||
      !trackId.startsWith(ticket.provider + ":")
    )
      throw invalidRequest();
    if (ticket.source.preview)
      throw new AccountHttpError(409, "PREVIEW_NO_HISTORY", "试听片段不计入听歌记录");
    return {
      accountId: ticket.bindingId,
      credentialVersion: ticket.credentialVersion,
    };
  } catch (error) {
    if (error instanceof PlatformError)
      throw new AccountHttpError(error.status, error.code, error.message);
    throw error;
  }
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

    const track = checkedTrack(id, body.track);
    const started = playedAt(body.playedAt);
    const account = await requireSiteSession(request);
    const binding =
      seq === 0 ? initialBinding(account, body.mediaUrl, track.id) : undefined;
    const result = await internalRequest<SavedEvent>(
      "/history/events/" + eventId.toLowerCase(),
      {
        method: "PUT",
        account,
        sessionToken: account.sessionToken,
        requestId: account.requestId,
        json: { track, playedAt: started, listenedMs, seq, ...binding },
      },
    );
    return Response.json(result);
  });
}
