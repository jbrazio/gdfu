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

// START can take about 2 minutes: the card says that the proxy still tries, and Cancel stays available.
assert.match(dfuSection, /phase === "starting"[\s\S]*t\([^)]*"dfuStarting"/);
assert.match(dfuSection, /onClick=\{onCancel\} disabled=\{validating\}/);
assert.match(dfuSection, /progress\?\.retrying \? "dfuRetrying"/);
// Without a FINISH ACK the text must not say that the image passed validation.
assert.match(dfuSection, /progress\?\.validated \? "dfuUnverifiedBootloader" : "dfuUnverifiedFinish"/);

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

// "Try again" waits only for a challenge that a session used (storeUsedChallenge, tested in dfuAuth.test.ts).
assert.match(page, /storeUsedChallenge\(usedChallenges\.current, selectedTarget\.targetId, value\.usedChallenge\)/);

// The fingerprint probe writes SELECT_TARGET. It must not run during a session, and a session waits for it.
assert.match(page, /if \(!ble \|\| probeId === null \|\| discovering \|\| preparing\.current \|\| sessionRef\.current\) \{\s*return;\s*\}[^}]*probe\.current = probeTargetAuth/);
assert.match(page, /await probe\.current;[\s\S]*new DfuSession\(/);
assert.match(page, /preparing\.current = true;\s*stopDiscovery\(\);/, "the end of the scan must not start a probe");
assert.match(page, /\}, \[discovering, probeId\]\);/, "a new scan reads the fingerprint again");
assert.equal(page.match(/probeTargetAuth\(/g)?.length, 1);
