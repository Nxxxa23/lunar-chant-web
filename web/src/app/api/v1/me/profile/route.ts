import { accountData } from "@/server/account/account-data";

export function GET(request: Request) {
  return accountData(request, "profile");
}

export function PATCH(request: Request) {
  return accountData(request, "profile");
}
