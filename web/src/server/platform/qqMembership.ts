import "server-only";

import {
  getQualityOption,
  type MusicMembership,
  type PlaybackQuality,
} from "@/shared/lib/playbackQuality";
import { qqGatewayRequest, readQqGatewayCredential } from "./qqGateway";
import { PlatformError } from "./request";
import { user_vip_info } from "qqmusic-api-enhanced";
import {
  checkQqRejection,
  qqCall,
  sdkSession,
  invalidQqResponse,
} from "./qqSdk";

async function readMembership(
  cookie: string,
  userId: string,
): Promise<MusicMembership> {
  const body = await qqCall("qq-membership", () =>
    user_vip_info({ cookie, uin: userId }),
  );
  await checkQqRejection(cookie, body.code);
  if (![0, 200].includes(body.code) || !body.vip)
    throw invalidQqResponse("qq-membership", body.code);
  const { vipStatus, vipTier, vipExpireTime } = body.vip;
  if (
    vipStatus !== "vip" &&
    !Object.keys(body.data ?? {}).some((key) => key !== "code")
  )
    return { tier: "unknown" };
  if (vipExpireTime && vipExpireTime <= Date.now()) return { tier: "unknown" };
  // The SDK's generic vip flag also covers legacy green diamond accounts.
  const identity = body.data?.data?.identity ?? body.data?.identity;
  const tier =
    vipStatus === "nonVip"
      ? "none"
      : vipStatus !== "vip"
        ? "unknown"
        : vipTier === "svip"
          ? "qq-super"
          : vipTier === "vip" && Number(identity?.HugeVip) > 0
            ? "qq-green"
            : "other";
  return {
    tier,
    expiresAt: vipExpireTime,
    checkPerTrack: tier === "qq-green" || tier === "qq-super",
  };
}

export async function getQqMembership(
  credential: string,
  providerUserId: string,
): Promise<MusicMembership> {
  const cookie = sdkSession(credential);
  if (cookie) return readMembership(cookie, providerUserId);
  const gatewayCredential = readQqGatewayCredential(credential);
  if (!gatewayCredential) return { tier: "unknown" };
  const result = await qqGatewayRequest("/membership", {
    credential: gatewayCredential,
    providerUserId,
  });
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new PlatformError(
      502,
      "PLATFORM_INVALID_RESPONSE",
      "QQ音乐未返回有效的会员信息。",
    );
  }
  const { tier, expiresAt, qualities } = result as Record<string, unknown>;
  const membership: MusicMembership = {
    tier:
      tier === "none" ||
      tier === "qq-music" ||
      tier === "qq-green" ||
      tier === "qq-super" ||
      tier === "other"
        ? tier
        : "unknown",
  };
  if (
    typeof expiresAt === "number" &&
    Number.isSafeInteger(expiresAt) &&
    expiresAt > 0
  ) {
    if (expiresAt <= Date.now()) return { tier: "unknown" };
    membership.expiresAt = expiresAt;
  }
  if (Array.isArray(qualities)) {
    const known = new Set<PlaybackQuality>();
    for (const value of qualities) {
      const quality = getQualityOption("qq", value);
      if (quality) known.add(quality.id);
    }
    membership.qualities = [...known];
  }
  return membership;
}
