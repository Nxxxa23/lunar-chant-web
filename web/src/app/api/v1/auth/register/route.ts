
import { authenticate } from "@/server/account/site-auth";

export function POST(request: Request) {
  return authenticate(request, "register");
}
