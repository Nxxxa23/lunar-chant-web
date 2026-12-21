import { unlinkAccount } from "@/server/account/session";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return unlinkAccount(request, (await params).id);
}
