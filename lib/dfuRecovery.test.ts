import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resetScope } from "./reset";

const page = readFileSync("app/page.tsx", "utf8");
const targets = readFileSync("components/TargetSection.tsx", "utf8");

// A failed run must keep its progress (errorMessage) so DfuSection shows the alert.
assert.doesNotMatch(page, /if \(value\.phase === "failed"\) \{\s*reset\(/);
assert.match(page, /value\.phase === "success" \|\| value\.phase === "unverified" \|\| value\.phase === "failed" \|\| value\.phase === "cancelled"/);
assert.doesNotMatch(targets, /ttlSeconds/);
assert.doesNotMatch(targets, /<Chip/);

// Bootloader updates are verified by the returning beacon only if the page tells the session so.
assert.match(page, /\.\.\.sessionVerification\(image\)/);

// The result text comes from the finished session (resultMessages, tested in dfu.test.ts), so
// selecting another file cannot rewrite it. A non-GDFU bootloader (OTAFIX) gets its own text there.
const dfuSection = readFileSync("components/DfuSection.tsx", "utf8");
assert.match(dfuSection, /resultMessages\(progress\)/);
assert.doesNotMatch(dfuSection, /packageKind\(image|sessionVerification\(image/);
assert.match(dfuSection, /verifyBootUnconfirmed/);
assert.match(dfuSection, /dfuUnverifiedBootloader/);
assert.doesNotMatch(dfuSection, /errForcedUnverified/);

// Reset causes. A lost link keeps the selected firmware; the user's Disconnect, a new scan or
// connect start fresh. "Flash another target" keeps the proxy connected and its details.
assert.deepEqual(resetScope("linkLost"), { image: false, proxy: true });
assert.deepEqual(resetScope("disconnect"), { image: true, proxy: true });
assert.deepEqual(resetScope("scan"), { image: true, proxy: true });
assert.deepEqual(resetScope("connect"), { image: true, proxy: true });
assert.deepEqual(resetScope("flashAnother"), { image: true, proxy: false });
assert.match(page, /onUnexpectedDisconnect: \(\) => \{\s*reset\("linkLost"\)/);
assert.match(page, /handleDisconnect = useCallback\(async \(\) => \{\s*reset\("disconnect"\)/);
assert.match(page, /onFlashAnother=\{\(\) => reset\("flashAnother"\)\}/);
// Every reset retires the session, so a reconnect never resumes it.
assert.match(page, /const reset = useCallback\(\(cause: ResetCause\): void => \{[^}]*sessionRef\.current\?\.retire\(\);/);
