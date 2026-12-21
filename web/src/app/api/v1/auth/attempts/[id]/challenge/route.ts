import { authHandlers } from "@/server/account/auth";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return authHandlers.action(request, (await params).id, "challenge");
}
