import { importProfile } from "@/server/account/account-data";

export function POST(request: Request) {
  return importProfile(request);
}
