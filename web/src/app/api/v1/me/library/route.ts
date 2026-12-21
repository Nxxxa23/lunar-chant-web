import { getLibrary } from "@/server/account/library";

export function GET(request: Request) {
  return getLibrary(request);
}
