import type { Notice } from "@/shared/contracts";
export function notify(input: Notice) {
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent<Notice>("lunarchant:notice", { detail: input }),
    );
}
