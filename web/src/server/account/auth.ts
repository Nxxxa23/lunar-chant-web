import "server-only";

import {
  cancelAuth,
  pollAuth,
  startAuth,
  submitChallenge,
  verifyAuth,
} from "@/server/platform";
import { createAuthHandlers } from "./auth-handlers";

export const authHandlers = createAuthHandlers({
  startAuth,
  pollAuth,
  cancelAuth,
  submitChallenge,
  verifyAuth,
});
