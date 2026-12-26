import "server-only";

import type {
  AccountSummary,
  ProfilePatch,
  SiteProfile,
} from "@/shared/contracts";
import { avatarTarget } from "@/server/music/media";
import {
  assertBindingCurrent,
  matchBindingHeaders,
  requireBinding,
  internalFetch,
  internalJson,
  internalRequest,
  requireSiteSession,
} from "./client";
import {
  AccountHttpError,
  accountResponse,
  invalidRequest,
  jsonObject,
  unavailable,
} from "./http";

type AccountResource = "profile" | "settings";

const imageTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);
const assetId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function accountData(request: Request, resource: AccountResource) {
  return accountResponse(request, async () => {
    const account = await requireSiteSession(request);
    const json =
      request.method === "GET" ? undefined : await jsonObject(request);
    return Response.json(
      await internalRequest(`/me/${resource}`, {
        account,
        sessionToken: account.sessionToken,
        requestId: account.requestId,
        method: request.method,
        json,
        signal: request.signal,
      }),
    );
  });
}

function assetLimit() {
  const raw = process.env.APP_ASSET_MAX_BYTES ?? "10485760";
  const limit = Number(raw);
  if (!/^\d+$/.test(raw) || limit < 1 || limit > 2_147_483_647)
    throw unavailable();
  return limit;
}

function tooLarge() {
  return new AccountHttpError(413, "INVALID_REQUEST", "图片超过上传体积上限");
}

async function readUpload(request: Request, limit: number) {
  const type = request.headers.get("Content-Type");
  if (!type || !/^multipart\/form-data\s*;/i.test(type) || !request.body)
    throw invalidRequest();
  const envelopeLimit = limit + 65_536;
  if (Number(request.headers.get("Content-Length")) > envelopeLimit)
    throw tooLarge();

  let size = 0;
  const bounded = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > envelopeLimit) throw tooLarge();
        controller.enqueue(chunk);
      },
    }),
  );
  const form = await new Response(bounded, {
    headers: { "Content-Type": type },
  })
    .formData()
    .catch(() => {
      throw size > envelopeLimit ? tooLarge() : invalidRequest();
    });
  const file = form.get("file");
  if (
    !(file instanceof File) ||
    file.size === 0 ||
    Array.from(form.keys()).length !== 1
  ) {
    throw invalidRequest();
  }
  if (file.size > limit) throw tooLarge();
  const body = new FormData();
  body.set("file", file, "image");
  return body;
}

export function uploadAccountAsset(request: Request, kind: string) {
  return accountResponse(request, async () => {
    if (kind !== "avatar" && kind !== "background") throw invalidRequest();
    const account = await requireSiteSession(request);
    const body = await readUpload(request, assetLimit());
    const result = await internalRequest(`/me/assets/${kind}`, {
      account,
      sessionToken: account.sessionToken,
      requestId: account.requestId,
      method: "POST",
      body,
      signal: request.signal,
    });
    return Response.json(result, { status: 201 });
  });
}

export function getAccountAsset(request: Request, id: string) {
  return accountResponse(request, async () => {
    if (!assetId.test(id)) throw invalidRequest();
    const account = await requireSiteSession(request, {
      allowMissingAccountHeaders: true,
    });
    const response = await internalFetch(`/me/assets/${id}`, {
      account,
      sessionToken: account.sessionToken,
      requestId: account.requestId,
      signal: request.signal,
    });
    if (!response.ok) {
      await internalJson(response);
      throw unavailable();
    }
    const type = response.headers.get("Content-Type");
    if (!type || !imageTypes.has(type) || !response.body) {
      await response.body?.cancel();
      throw unavailable();
    }
    const headers = new Headers({
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
    });
    const length = response.headers.get("Content-Length");
    if (length) headers.set("Content-Length", length);
    return new Response(response.body, { headers });
  });
}

function avatarUnavailable() {
  return new AccountHttpError(
    502,
    "AVATAR_UNAVAILABLE",
    "无法读取平台头像，可单独导入昵称",
  );
}

async function platformAvatar(binding: AccountSummary, signal: AbortSignal) {
  if (!binding.avatarUrl) throw avatarUnavailable();
  const limit = assetLimit();
  try {
    let url = avatarTarget(binding.avatarUrl, binding.provider);
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
    for (let hop = 0; hop <= 3; hop++) {
      const image = await fetch(url, {
        signal: timeout,
        redirect: "manual",
        cache: "no-store",
        credentials: "omit",
      });
      if ([301, 302, 303, 307, 308].includes(image.status)) {
        await image.body?.cancel();
        const location = image.headers.get("location");
        if (!location) throw avatarUnavailable();
        url = avatarTarget(location, binding.provider, url);
        continue;
      }
      const contentType = image.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase();
      const mime = contentType === "image/jpg" ? "image/jpeg" : contentType;
      if (!image.ok || !image.body || !mime || !imageTypes.has(mime)) {
        await image.body?.cancel();
        throw avatarUnavailable();
      }
      if (Number(image.headers.get("content-length")) > limit) {
        await image.body.cancel();
        throw tooLarge();
      }
      let size = 0;
      const bytes = image.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            size += chunk.byteLength;
            if (size > limit) throw tooLarge();
            controller.enqueue(chunk);
          },
        }),
      );
      const payload = new FormData();
      payload.set(
        "file",
        new Blob([await new Response(bytes).arrayBuffer()], { type: mime }),
        "avatar",
      );
      return payload;
    }
  } catch (error) {
    if (error instanceof AccountHttpError) throw error;
  }
  throw avatarUnavailable();
}

export function importProfile(request: Request) {
  return accountResponse(request, async () => {
    const account = await requireSiteSession(request);
    matchBindingHeaders(request, account.session);
    const { provider, nickname, avatar } = await jsonObject(request);
    if (
      (provider !== "netease" && provider !== "kugou" && provider !== "qq") ||
      typeof nickname !== "boolean" ||
      typeof avatar !== "boolean" ||
      (!nickname && !avatar)
    )
      throw invalidRequest();
    const binding = requireBinding(account.session, provider);
    const options = {
      account,
      sessionToken: account.sessionToken,
      requestId: account.requestId,
      signal: request.signal,
    };
    const patch: ProfilePatch = {};
    if (nickname) {
      if (!binding.nickname.trim())
        throw new AccountHttpError(
          409,
          "NICKNAME_UNAVAILABLE",
          "音乐平台未提供昵称",
        );
      patch.nickname = binding.nickname;
    }
    if (avatar) {
      const body = await platformAvatar(binding, request.signal);
      const asset = await internalRequest<{ assetId: string }>(
        "/me/assets/avatar",
        { ...options, method: "POST", body },
      );
      if (!assetId.test(asset.assetId)) throw unavailable();
      patch.avatarAssetId = asset.assetId;
      patch.avatarOriginalAssetId = asset.assetId;
      patch.avatarCrop = null;
    }
    await assertBindingCurrent(account, provider);
    const saved = await internalRequest<SiteProfile>("/me/profile", {
      ...options,
      method: "PATCH",
      headers: {
        "X-Binding-Revision": String(account.session.bindingRevision),
      },
      json: patch,
    });
    return Response.json(saved);
  });
}
