import { accountData } from "@/server/account/account-data";

export function GET(request: Request) {
  return accountData(request, "ui-state");
}

export function PUT(request: Request) {
  return accountData(request, "ui-state");
}
