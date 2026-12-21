import "server-only";

import {
  pollAuth,
  startAuth,
  submitChallenge,
  verifyAuth,
} from "@/server/platform";
import { createAuthHandlers } from "./auth-handlers";

export const authHandlers = createAuthHandlers({
  startAuth,
  pollAuth,
  submitChallenge,
  verifyAuth,
});
