import { getAccountAsset, uploadAccountAsset } from "@/server/account/account-data";

type AssetRoute = { params: Promise<{ segment: string }> };

export async function GET(request: Request, { params }: AssetRoute) {
  return getAccountAsset(request, (await params).segment);
}

export async function POST(request: Request, { params }: AssetRoute) {
  return uploadAccountAsset(request, (await params).segment);
}
