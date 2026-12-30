import assert from "node:assert/strict";
import type { DiscoveredTarget, RadioConfig } from "./bluetooth";
import { bootloaderKeepsRadioDfu, checkCompatibility, firmwareBoards, forceFinish, proxyCanForce, readBootloaderMarker, sessionVerification, updateBlocker } from "./compat";
import type { DfuManifest, FirmwareImage } from "./firmware";

// Firmware packages carry no board metadata; the file name is all there is.
const names: [string, number[]][] = [
  ["Heltec_t114_repeater-v1.19.0-a292187.zip", [1]],
  ["Heltec_t114_without_display_repeater-v1.19.0-a292187.zip", [1]],
  ["heltec_t114-repeater-noscreen-e6da09f.zip", [1]],
  ["firmware-heltec-mesh-node-t114-2.7.0-ota.zip", [1]],
  ["ProMicro_repeater-2026.9.2-lusofw-6ad664c.zip", [2]],
  ["promicro_sx1262-repeater-e6da09f.zip", [2]],
  ["firmware-nrf52_promicro_diy_tcxo-2.7.0-ota.zip", [2]],
  ["SenseCap_Solar_repeater-2026.9.2-lusofw-6ad664c.zip", [3]],
  ["sensecap_solar-repeater-e6da09f.zip", [3]],
  ["firmware-seeed_solar_node-2.7.0-ota.zip", [3]],
  ["sensecap_solar_p1_repeater-2026.12.3_868_s140_7.3.0.zip", [3]],
  ["RAK_3401_repeater-2026.9.2-lusofw-6ad664c.zip", [4]],
  ["rak3401_1watt-repeater-e6da09f.zip", [4]],
  ["RAK_4631_repeater-2026.9.2-lusofw-6ad664c.zip", [5]],
  ["rak4631-repeater-e6da09f.zip", [5]],
  ["Xiao_nrf52_repeater-2026.9.2-lusofw-6ad664c.zip", [6, 7]],
  ["xiao_nrf52840-repeater-e6da09f.zip", [6, 7]],
  ["firmware-seeed_xiao_nrf52840_kit-2.7.0-ota.zip", [6, 7]],
  ["wio_tracker_l1-repeater-e6da09f.zip", [8]],
  ["wio_tracker_l1_1w-repeater-e6da09f.zip", [8]],
  ["heltec_t096_repeater-2026.12.3_868_s140_6.1.1.zip", [10]],
  ["heltec_mesh_node_t096-repeater-e6da09f.zip", [10]],
  ["firmware-heltec-mesh-node-t096-2.7.0-ota.zip", [10]],
  ["gat562_30s-repeater-e6da09f.zip", []],
];
for (const [name, boards] of names) {
  assert.deepEqual(firmwareBoards(name), boards, name);
}

{
  const image = new Uint8Array(96);
  assert.equal(readBootloaderMarker(image, 16, 0), null, "no bootloader in the package");
  assert.equal(readBootloaderMarker(image, 16, 80), null, "OTAFIX / stock BLE");
  image.set(new TextEncoder().encode("GDFU-RF:b3:p2\0"), 26);
  assert.deepEqual(readBootloaderMarker(image, 16, 80), { board: 3, profile: 2 });
  assert.equal(readBootloaderMarker(image, 48, 48), null, "marker in the SoftDevice part does not count");
  const twoDigit = new Uint8Array(96);
  twoDigit.set(new TextEncoder().encode("GDFU-RF:b3:p12\0"), 30);
  assert.deepEqual(readBootloaderMarker(twoDigit, 16, 80), { board: 3, profile: 12 }, "NUL terminator: p12 is not p1");
  const unterminated = new Uint8Array(96);
  unterminated.set(new TextEncoder().encode("GDFU-RF:b3:p2X"), 30);
  assert.equal(readBootloaderMarker(unterminated, 16, 80), null, "marker must end with NUL");
}

{
  const marker = new TextEncoder().encode("GDFU-RF:b1:p1\0");
  const image = new Uint8Array(64);
  assert.equal(bootloaderKeepsRadioDfu(image, 16, 0), true);
  assert.equal(bootloaderKeepsRadioDfu(image, 16, 48), false);
  image.set(marker, 0);
  assert.equal(bootloaderKeepsRadioDfu(image, 16, 48), false);
  image.set(marker, 40);
  assert.equal(bootloaderKeepsRadioDfu(image, 16, 48), true);
}

const manifest: DfuManifest = { dfuVersion: 0.5, deviceType: 82, deviceRevision: 52840, applicationVersion: 0, softdeviceReq: [], firmwareCrc16: null, sdSize: 0, blSize: 0 };
function image(name: string, sdSize: number, blSize: number, marker?: string): FirmwareImage {
  const appData = new Uint8Array(Math.max(64, sdSize + blSize));
  if (marker) {
    appData.set(new TextEncoder().encode(`${marker}\0`), sdSize + 8);
  }
  return { name, initData: new Uint8Array(14), appData, manifest: { ...manifest, sdSize, blSize }, computedCrc16: 0, sizeBytes: appData.length };
}
const target = (board: number, profile = 1): DiscoveredTarget => ({ targetId: 1, profile, rssi: -70, ttlSeconds: 5, board });

assert.deepEqual(checkCompatibility(image("heltec_t114_repeater-2026.12.3_433_s140_7.3.0.zip", 32, 32, "GDFU-RF:b1:p1"), target(1)), { status: "match" });
assert.deepEqual(
  checkCompatibility(image("sensecap_solar_p1_repeater-2026.12.3_433_s140_7.3.0.zip", 32, 32, "GDFU-RF:b3:p1"), target(1)),
  { status: "mismatch", reason: "board", expected: "SenseCAP Solar P1", actual: "Heltec T114" },
);
assert.deepEqual(
  checkCompatibility(image("heltec_t114_repeater-2026.12.3_868_s140_7.3.0.zip", 32, 32, "GDFU-RF:b1:p2"), target(1)),
  { status: "mismatch", reason: "band", expected: "868 MHz", actual: "433 MHz" },
);
assert.deepEqual(checkCompatibility(image("sensecap_solar_p1_repeater-2026.12.3_433_s140_7.3.0.zip", 32, 32, "GDFU-RF:b3:p1"), target(0)), { status: "unknown" }, "unknown target board: the band is checked, the board cannot be");
assert.deepEqual(
  checkCompatibility(image("sensecap_solar_p1_repeater-2026.12.3_868_s140_7.3.0.zip", 32, 32, "GDFU-RF:b3:p2"), target(0)),
  { status: "mismatch", reason: "band", expected: "868 MHz", actual: "433 MHz" },
  "unknown target board: a band mismatch is still reported",
);
assert.deepEqual(checkCompatibility(image("otafix_s140.zip", 32, 32), target(1)), { status: "unknown" }, "non-GDFU bootloader: the downgrade confirm handles it");
assert.deepEqual(checkCompatibility(image("heltec_t114_repeater-2026.12.3_433_nosd.zip", 0, 64, "GDFU-RF:b1:p1"), target(1)), { status: "mismatch", reason: "bootloaderOnly", expected: "_s140", actual: "_nosd" });
assert.deepEqual(checkCompatibility(image("Heltec_t114_repeater-v1.19.0-a292187.zip", 0, 0), target(1)), { status: "match" });
assert.deepEqual(checkCompatibility(image("Xiao_nrf52_repeater-2026.9.2-lusofw-6ad664c.zip", 0, 0), target(7)), { status: "match" });
assert.deepEqual(
  checkCompatibility(image("SenseCap_Solar_repeater-2026.9.2-lusofw-6ad664c.zip", 0, 0), target(1)),
  { status: "mismatch", reason: "board", expected: "SenseCAP Solar P1", actual: "Heltec T114" },
);
assert.deepEqual(checkCompatibility(image("gat562_30s-repeater-e6da09f.zip", 0, 0), target(1)), { status: "unknown" });
assert.deepEqual(
  checkCompatibility(image("heltec_mesh_node_t096-repeater-e6da09f.zip", 0, 0), target(1)),
  { status: "mismatch", reason: "board", expected: "Heltec T096", actual: "Heltec T114" },
);
assert.deepEqual(checkCompatibility(image("Heltec_t114_repeater-v1.19.0-a292187.zip", 0, 0), target(0)), { status: "unknown" });

console.log("compat tests passed");

// Session verification options derived from the package (what page.tsx hands to DfuSession).
assert.deepEqual(sessionVerification(image("Heltec_t114_repeater-v1.19.0-a292187.zip", 0, 0)), { expectBeacon: false, expectedBoard: 0 }, "firmware must boot, not beacon");
assert.deepEqual(sessionVerification(image("heltec_t114_repeater-2026.12.3_433_s140_7.3.0.zip", 32, 32, "GDFU-RF:b1:p1")), { expectBeacon: true, expectedBoard: 1 }, "GDFU bootloader beacons again with its board");
assert.deepEqual(sessionVerification(image("otafix_s140.zip", 32, 32)), { expectBeacon: false, expectedBoard: 0 }, "non-GDFU bootloader never beacons");
assert.deepEqual(sessionVerification(image("s140_only.zip", 64, 0)), { expectBeacon: true, expectedBoard: 0 }, "SoftDevice-only keeps the GDFU bootloader, which beacons");
console.log("sessionVerification tests passed");

// FINISH force flag: only a bootloader package can trip the target's marker check, so only a
// bootloader package is forced. A firmware board mismatch is the user's call, not the target's.
assert.equal(forceFinish(image("heltec_t114_repeater-2026.12.3_433_s140_7.3.0.zip", 32, 32, "GDFU-RF:b1:p1"), { status: "match" }), false);
assert.equal(forceFinish(image("heltec_t114_repeater-2026.12.3_433_s140_7.3.0.zip", 32, 32, "GDFU-RF:b1:p1"), { status: "mismatch", reason: "band", expected: "868 MHz", actual: "433 MHz" }), true);
assert.equal(forceFinish(image("otafix_s140.zip", 32, 32), { status: "unknown" }), true, "non-GDFU bootloader: downgrade");
assert.equal(forceFinish(image("SenseCap_Solar_repeater-2026.9.2-lusofw-6ad664c.zip", 0, 0), { status: "mismatch", reason: "board", expected: "SenseCAP Solar P1", actual: "Heltec T114" }), false, "firmware mismatch is not forced");
assert.equal(forceFinish(image("Heltec_t114_repeater-v1.19.0-a292187.zip", 0, 0), { status: "match" }), false);

// Proxy versions that send the force flag: [release, has file storage, expected].
const forceVersions: [string | null, boolean | null, boolean][] = [
  // ESP32 proxy, the only one with file storage
  ["2026.11.3", true, false],
  ["2026.12.1-rc1-3ff2841", true, false],
  ["2026.12.1", true, true],
  ["2026.12.1-dirty", true, true],
  ["2026.12.4-rc3-7520487", true, true],
  ["2027.1.1", true, true],
  // Companion Bootloader
  ["gdfu-2026.12.1", false, false],
  ["gdfu-2026.12.3", false, false],
  ["gdfu-2026.12.4-rc3-fc668793", false, false],
  ["gdfu-2026.12.4-rc3", false, false],
  ["gdfu-2026.12.4-rc4-fc668793", false, true],
  ["gdfu-2026.12.4-rc4-fc668793-dirty", false, true],
  ["gdfu-2026.12.4-rc10", false, true],
  ["gdfu-2026.12.4", false, true],
  ["gdfu-2026.12.4-dirty", false, true],
  ["2026.12.3", false, false],
  ["2026.12.4", false, true],
  ["gdfu-2027.1.1", false, true],
  // Type unknown: only the versions between the two minimums are in doubt, and those are refused.
  ["2026.11.3", null, false],
  ["2026.12.3", null, false],
  ["2026.12.4", null, true],
  // Absent or not readable
  [null, true, false],
  [null, false, false],
  ["", true, false],
  ["dev", false, false],
  ["0.0.0-unknown", true, false],
  ["2026.12.4-beta", true, false],
];
for (const [release, hasStorage, expected] of forceVersions) {
  assert.equal(proxyCanForce(release, hasStorage), expected, `${release}, storage ${hasStorage}`);
}
console.log("proxyCanForce tests passed");

// Update blockers: a USB-only package (bootloader without SoftDevice) is blocked with or without a target.
{
  const nosd = image("heltec_t114_repeater-2026.12.3_433_nosd.zip", 0, 48);
  const firmware = image("Heltec_t114_repeater-v1.19.0-a292187.zip", 0, 0);
  const s140 = image("heltec_t114_repeater-2026.12.3_433_s140_7.3.0.zip", 32, 32, "GDFU-RF:b1:p1");
  const radio: RadioConfig = { profile: 1, freqHz: 433175000, txPowerDbm: 10, bitrateBps: 0, deviationHz: 0, rxBwHz: 0 };
  const usbOnly = { key: "errBootloaderOnlyUsb" };
  assert.deepEqual(updateBlocker(nosd, null, null, true), usbOnly, "no target selected yet");
  assert.deepEqual(updateBlocker(nosd, target(1), radio, true), usbOnly, "target selected");
  assert.deepEqual(updateBlocker(nosd, { ...target(1), ttlSeconds: 0 }, radio, true), usbOnly, "the package reason comes first");
  assert.equal(updateBlocker(firmware, null, null, true), null, "OTA packages keep the checklist");
  assert.equal(updateBlocker(s140, null, radio, true), null);
  assert.equal(updateBlocker(null, null, null, true), null);
  assert.equal(updateBlocker(firmware, target(1), radio, true), null);
  assert.deepEqual(updateBlocker(firmware, { ...target(1), ttlSeconds: 0 }, radio, true), { key: "targetExpired" });
  assert.deepEqual(updateBlocker(s140, target(1, 2), radio, true), { key: "profileMismatch", params: { target: 2, proxy: 1 } });

  // A forced update needs a proxy that sends the flag. Every other update works with any proxy version.
  const otafix = image("otafix_s140.zip", 32, 32);
  const tooOld = { key: "errProxyCannotForce" };
  assert.deepEqual(updateBlocker(otafix, target(1), radio, false), tooOld, "bootloader without radio DFU");
  assert.deepEqual(updateBlocker(s140, target(3), radio, false), tooOld, "board mismatch");
  assert.equal(updateBlocker(otafix, target(1), radio, true), null);
  assert.equal(updateBlocker(s140, target(1), radio, false), null, "matching bootloader, old proxy");
  assert.equal(updateBlocker(firmware, target(1), radio, false), null, "firmware, old proxy");
  assert.equal(updateBlocker(firmware, target(3), radio, false), null, "a firmware mismatch sends no flag");
  console.log("updateBlocker tests passed");
}
