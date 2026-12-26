import "server-only";

import { PlatformError, reportPlatformFailure, withPlatformRequest } from "@/server/platform/request";
import type {
  ImportedPlaylist,
  AccountSummary,
  PlatformCredential,
  PlaylistImport,
} from "@/shared/contracts";
import {
  internalRequest,
  matchBindingHeaders,
  requireBinding,
  requireSiteSession,
  requestProvider,
  withPlatformCredential,
  type SiteSession,
} from "./client";
import {
  AccountHttpError,
  accountResponse,
  invalidRequest,
  jsonObject,
  requestIdFor,
} from "./http";

type PlaylistPlatform = Pick<
  typeof import("@/server/platform"),
  "readRemoteLists" | "readRemotePlaylist"
>;

async function readPlatform<T>(
  request: Request,
  auth: SiteSession,
  binding: AccountSummary,
  operation: string,
  run: (input: PlatformCredential, userId: string) => Promise<T>,
) {
  try {
    return await withPlatformCredential(auth, binding.provider, (input) =>
      withPlatformRequest(
        requestIdFor(request),
        request.signal,
        () => run(input, binding.providerUserId),
        90_000,
      ),
    );
  } catch (error) {
    if (error instanceof AccountHttpError) throw error;
    reportPlatformFailure(operation, error, requestIdFor(request));
    const details = { provider: binding.provider, operation };
    if (error instanceof PlatformError)
      throw new AccountHttpError(error.status, error.code, error.message, undefined, error.details ?? details);
    throw new AccountHttpError(
      502,
      "PLATFORM_ERROR",
      "本站未能处理这次歌单请求，请稍后重试。",
      undefined,
      details,
    );
  }
}

async function importInput(request: Request): Promise<PlaylistImport> {
  const { provider, providerPlaylistId, requestId, includeFavorites } =
    await jsonObject(request);
  if (
    (provider !== "netease" && provider !== "kugou" && provider !== "qq") ||
    typeof providerPlaylistId !== "string" ||
    !providerPlaylistId.trim() ||
    providerPlaylistId.length > 255 ||
    typeof requestId !== "string" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId) ||
    typeof includeFavorites !== "boolean"
  )
    throw invalidRequest();
  return { provider, providerPlaylistId, requestId, includeFavorites };
}

export function createPlaylistHandlers(platform: PlaylistPlatform) {
  return {
    remote(request: Request) {
      return accountResponse(request, async () => {
        const provider = requestProvider(request);
        const auth = await requireSiteSession(request);
        matchBindingHeaders(request, auth.session);
        const items = await readPlatform(
          request,
          auth,
          requireBinding(auth.session, provider),
          "playlists-list",
          platform.readRemoteLists,
        );
        return Response.json({ items });
      });
    },
    import(request: Request) {
      return accountResponse(request, async () => {
        const input = await importInput(request);
        const { provider, providerPlaylistId, requestId, includeFavorites } =
          input;
        const auth = await requireSiteSession(request);
        matchBindingHeaders(request, auth.session);
        const binding = requireBinding(auth.session, provider);
        const options = {
          method: "POST",
          account: auth,
          sessionToken: auth.sessionToken,
          requestId: auth.requestId,
        };
        const source = {
          accountId: binding.id,
          credentialVersion: binding.credentialVersion,
        };
        // 上次提交可能已完成，重试不能依赖原歌单或上游仍然可用。
        const receipt = await internalRequest<ImportedPlaylist | undefined>(
          "/playlists/import/receipt",
          { ...options, json: { ...input, ...source } },
        );
        if (receipt !== undefined) return Response.json(receipt);
        const playlist = await readPlatform(
          request,
          auth,
          binding,
          "playlist-import",
          async (credential, userId) => {
            const lists = await platform.readRemoteLists(credential, userId);
            const selected = lists.find(
              (list) =>
                list.provider === provider &&
                list.providerPlaylistId === providerPlaylistId,
            );
            if (!selected)
              throw new AccountHttpError(
                404,
                "RESOURCE_NOT_FOUND",
                "找不到选中的平台歌单，请刷新列表",
              );
            if (includeFavorites && !selected.isFavorite)
              throw invalidRequest();
            return platform.readRemotePlaylist(credential, selected);
          },
        );
        const result = await internalRequest<ImportedPlaylist>(
          "/playlists/import",
          {
            ...options,
            json: { requestId, playlist, includeFavorites, ...source },
          },
        );
        return Response.json(result);
      });
    },
  };
}
