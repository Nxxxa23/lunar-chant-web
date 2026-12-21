import "server-only";

import { internalFetch, internalJson, internalRequest, requireActiveAccount } from "./client";
import { AccountHttpError, accountResponse, invalidRequest, jsonObject, unavailable } from "./http";

type AccountResource = "playback-state" | "profile" | "settings" | "ui-state";

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const assetId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function accountData(request: Request, resource: AccountResource) {
  return accountResponse(request, async () => {
    const account = await requireActiveAccount(request);
    const json = request.method === "GET" ? undefined : await jsonObject(request);
    return Response.json(await internalRequest(`/me/${resource}`, {
      account, sessionToken: account.sessionToken, requestId: account.requestId,
      method: request.method, json, signal: request.signal,
    }));
  });
}

function assetLimit() {
  const raw = process.env.APP_ASSET_MAX_BYTES ?? "10485760";
  const limit = Number(raw);
  if (!/^\d+$/.test(raw) || limit < 1 || limit > 2_147_483_647) throw unavailable();
  return limit;
}

function tooLarge() {
  return new AccountHttpError(413, "INVALID_REQUEST", "图片超过上传体积上限");
}

async function readUpload(request: Request, limit: number) {
  const type = request.headers.get("Content-Type");
  if (!type || !/^multipart\/form-data\s*;/i.test(type) || !request.body) throw invalidRequest();
  const envelopeLimit = limit + 65_536;
  if (Number(request.headers.get("Content-Length")) > envelopeLimit) throw tooLarge();

  let size = 0;
  const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > envelopeLimit) throw tooLarge();
      controller.enqueue(chunk);
    },
  }));
  const form = await new Response(bounded, { headers: { "Content-Type": type } }).formData()
    .catch(() => { throw size > envelopeLimit ? tooLarge() : invalidRequest(); });
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0 || Array.from(form.keys()).length !== 1) {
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
    const account = await requireActiveAccount(request);
    if (kind === "avatar" && account.session.activeAccount?.provider !== "kugou") {
      throw new AccountHttpError(403, "ACCOUNT_ACCESS_DENIED", "当前平台不支持自定义头像");
    }
    const body = await readUpload(request, assetLimit());
    const result = await internalRequest(`/me/assets/${kind}`, {
      account, sessionToken: account.sessionToken, requestId: account.requestId,
      method: "POST", body, signal: request.signal,
    });
    return Response.json(result, { status: 201 });
  });
}

export function getAccountAsset(request: Request, id: string) {
  return accountResponse(request, async () => {
    if (!assetId.test(id)) throw invalidRequest();
    const account = await requireActiveAccount(request, { allowMissingAccountHeaders: true });
    const response = await internalFetch(`/me/assets/${id}`, {
      account, sessionToken: account.sessionToken, requestId: account.requestId, signal: request.signal,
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
    const headers = new Headers({ "Content-Type": type, "X-Content-Type-Options": "nosniff" });
    const length = response.headers.get("Content-Length");
    if (length) headers.set("Content-Length", length);
    return new Response(response.body, { headers });
  });
}
