import { removeMember } from "@/server/account/library";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; memberId: string }> },
) {
  const { id, memberId } = await params;
  return removeMember(request, id, memberId);
}
