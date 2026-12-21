import { getFavorites } from "@/server/account/library";

export function GET(request: Request) {
  return getFavorites(request);
}
