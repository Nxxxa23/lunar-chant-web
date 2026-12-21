import { authHandlers } from "@/server/account/auth";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return authHandlers.cancel(request, (await params).id);
}
