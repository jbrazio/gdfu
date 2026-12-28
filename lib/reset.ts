/** Why the page resets its state. */
export type ResetCause = "connect" | "scan" | "disconnect" | "linkLost" | "flashAnother";

/**
 * What a reset clears besides targets and the update, which it always clears. The update session
 * is always retired, so a reconnect never resumes it.
 * - `image`: the selected firmware. A lost link keeps it, because the user did not ask for a fresh
 *   start and only has to reconnect.
 * - `proxy`: the proxy details (radio config, storage, errors). "Flash another target" keeps the
 *   proxy connected, so it keeps them.
 */
export function resetScope(cause: ResetCause): { image: boolean; proxy: boolean } {
  return {
    image: cause !== "linkLost",
    proxy: cause !== "flashAnother",
  };
}

/** Keeps the challenge that a session reports, so that "Try again" can wait for a different one. */
export function storeUsedChallenge(stored: Map<number, Uint8Array>, targetId: number, used: Uint8Array | null): void {
  if (used) {
    stored.set(targetId, used);
  } else {
    stored.delete(targetId); // no START sent yet, or the target refused it: no session to wait for
  }
}
