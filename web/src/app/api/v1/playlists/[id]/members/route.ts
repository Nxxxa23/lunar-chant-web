import { addMember } from "@/server/account/library";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return addMember(request, id);
}
