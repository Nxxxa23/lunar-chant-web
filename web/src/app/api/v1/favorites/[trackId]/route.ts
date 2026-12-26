import { putFavorite } from "@/server/account/library";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ trackId: string }> },
) {
  const { trackId } = await params;
  return putFavorite(request, trackId);
}
