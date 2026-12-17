import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("app/page.tsx", "utf8");
const targets = readFileSync("components/TargetSection.tsx", "utf8");

// A failed run must keep its progress (errorMessage) so DfuSection shows the alert.
assert.doesNotMatch(page, /if \(value\.phase === "failed"\) \{\s*resetSession\(\);/);
assert.match(page, /value\.phase === "success" \|\| value\.phase === "unverified" \|\| value\.phase === "failed" \|\| value\.phase === "cancelled"/);
assert.doesNotMatch(targets, /ttlSeconds/);
assert.doesNotMatch(targets, /<Chip/);

// Bootloader updates are verified by the returning beacon only if the page tells the session so.
assert.match(page, /\.\.\.sessionVerification\(image\)/);

// A non-GDFU bootloader (OTAFIX) never beacons again: its success text must not promise a radio target.
const dfuSection = readFileSync("components/DfuSection.tsx", "utf8");
assert.match(dfuSection, /dfuSuccessBootloaderNoRadio/);
assert.match(dfuSection, /verifyBootNoBeacon/);
assert.match(dfuSection, /verifyBootUnconfirmed/);
assert.match(dfuSection, /dfuUnverifiedBootloader/);
assert.doesNotMatch(dfuSection, /errForcedUnverified/);
