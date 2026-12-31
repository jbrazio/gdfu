import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TargetSection } from "@/components/TargetSection";
import type { DiscoveredTarget } from "./bluetooth";

// tsx compiles JSX to React.createElement (tsconfig has "jsx": "preserve"); Next adds the import itself.
(globalThis as { React?: typeof React }).React = React;

const noop = (): void => {};
/** Accessible name of the lock, or null without a lock. The key store is unreadable, so no key status text shows. */
function lock(caps?: number): string | null {
  const target: DiscoveredTarget = { targetId: 0x12345678, board: 1, profile: 0, rssi: -60, ttlSeconds: 30, caps };
  const html = renderToStaticMarkup(
    <TargetSection
      connected targets={[target]} selectedTarget={null} discovering={false} dfuActive={false}
      onSelect={noop} onStartDiscovery={noop} keys={new Map()} keysUnreadable proxyAuth
      selectedFingerprint={null} onManageKeys={noop}
    />,
  );
  return /data-testid="(Lock\w*Icon)".*?<title>(.*?)<\/title>/.exec(html)?.slice(1).join(": ") ?? null;
}

assert.equal(lock(0x04), "LockOpenIcon: No key", "supports keys, has none");
assert.equal(lock(0x06), "LockIcon: Protected", "has a key");
assert.equal(lock(0x02), "LockIcon: Protected", "has a key, bootloader without the support bit");
assert.equal(lock(0x01), null, "no key support");
assert.equal(lock(undefined), null, "old proxy without capabilities");
