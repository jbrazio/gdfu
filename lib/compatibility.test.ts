import assert from "node:assert/strict";
import {
  normalizeRssi,
  normalizeDiscoveredProxy,
  signalStrength,
  signalBars,
  shouldStopDiscovery,
  selectBleTransport,
  nativeBleReadiness,
  isTargetProfileCompatible,
  shouldReportDisconnect,
  isNativeNotConnected,
  companionRadioId,
  companionStartupProfile,
  companionStartupTxPower,
  parseDiscovery,
  proxyScanOptions,
  GDFU_SERVICE_UUID,
  type DiscoveredTarget,
  type RadioConfig,
  waitUntilDisconnected,
  CAP_AUTH,
  GDFU_CHAR_UUIDS,
  GdfuBle,
  WebBluetoothTransport,
  parseTargetAuth,
} from "./bluetooth";

const target: DiscoveredTarget = {
  targetId: 0x01020304,
  profile: 1,
  rssi: -80,
  ttlSeconds: 5,
  board: 0,
};

const radio: RadioConfig = {
  profile: 1,
  freqHz: 433_100_000,
  txPowerDbm: 10,
  bitrateBps: 80_000,
  deviationHz: 28_000,
  rxBwHz: 187_200,
};

export function runCompatibilityTests(): void {
  assert.equal(
    selectBleTransport({ native: true, webBluetooth: true }),
    "capacitor",
    "native runtimes must use the Capacitor BLE transport even when Web Bluetooth exists",
  );
  assert.equal(
    selectBleTransport({ native: false, webBluetooth: true }),
    "web",
    "browsers with Web Bluetooth must use the web transport",
  );
  assert.equal(
    nativeBleReadiness({ initialized: false }),
    "permissions",
    "failed native BLE initialization must block the app for permissions",
  );
  assert.equal(
    nativeBleReadiness({ initialized: true }),
    "ready",
    "disabled Bluetooth must not block the native app",
  );
  assert.deepEqual(
    proxyScanOptions(),
    { services: [GDFU_SERVICE_UUID] },
    "proxy scan must filter only by GDFU service UUID, not advertised name",
  );
  assert.deepEqual(
    normalizeDiscoveredProxy({ device: { deviceId: "01:02" }, localName: "GFSK DFU Bench", rssi: -61 }),
    { deviceId: "01:02", name: "GFSK DFU Bench", rssi: -61 },
    "native scan results must expose selectable proxy data",
  );
  assert.deepEqual(
    normalizeDiscoveredProxy({ device: { deviceId: "03:04" } }),
    { deviceId: "03:04", name: "Unnamed proxy", rssi: null },
    "missing advertised names and RSSI must remain readable",
  );
  assert.equal(
    nativeBleReadiness({ initialized: "unavailable" }),
    "unavailable",
    "unsupported native BLE must not be presented as a permission problem",
  );
  assert.equal(normalizeRssi("-74"), -74, "native RSSI string must parse to dBm");
  assert.equal(normalizeRssi("unknown"), null, "invalid native RSSI must not render an indicator");
  assert.equal(signalStrength(-91), "weak", "RSSI below -90 dBm must be weak");
  assert.equal(signalStrength(-90), "medium", "RSSI at -90 dBm must be medium");
  assert.equal(signalStrength(-75), "strong", "RSSI at -75 dBm must be strong");
  assert.equal(signalBars(-91), 1, "weak RSSI must show one bar");
  assert.equal(signalBars(-90), 2, "medium RSSI must show two bars");
  assert.equal(signalBars(-75), 3, "strong RSSI must show three bars");
  assert.equal(signalBars(-61), 3, "RSSI below -60 dBm must not fill the indicator");
  assert.equal(signalBars(-60), 4, "RSSI at -60 dBm must fill all four bars");
  assert.equal(shouldStopDiscovery(4_999), false, "target discovery must keep running before five seconds");
  assert.equal(shouldStopDiscovery(5_000), true, "target discovery must stop after five seconds");
  assert.equal(isTargetProfileCompatible(target, radio), true, "matching profiles must be allowed");
  assert.equal(
    isTargetProfileCompatible(target, { ...radio, profile: 2 }),
    false,
    "mismatched target and proxy profiles must be blocked before DFU",
  );
  assert.equal(
    shouldReportDisconnect(true),
    true,
    "unexpected GATT disconnect must be reported",
  );
  assert.equal(
    shouldReportDisconnect(false),
    false,
    "user-requested disconnect must not show a proxy error",
  );
  // [count][2 x 8-byte record] from an old proxy, then the same with the board trailer.
  const records = [1, 2, 3, 4, 1, 0xb0, 0, 5, 9, 9, 9, 9, 2, 0xc0, 0, 7];
  const boards = (bytes: number[]) =>
    parseDiscovery(new DataView(Uint8Array.from([2, ...bytes]).buffer)).map((t) => t.board);
  assert.deepEqual(boards(records), [0, 0], "old proxy without trailer must give unknown boards");
  assert.deepEqual(boards([...records, 1, 7]), [1, 7], "board trailer must map to records in order");
  // Capabilities trailer (gdfu-bootloader#78): found by length only, 1 + count x 10 bytes or more.
  const caps = (bytes: number[]) =>
    parseDiscovery(new DataView(Uint8Array.from([2, ...bytes]).buffer)).map((t) => t.caps);
  assert.deepEqual(caps(records), [0, 0], "no board IDs: capabilities are unknown");
  assert.deepEqual(caps([...records, 1, 7]), [0, 0], "released proxy with board IDs: capabilities are unknown");
  assert.deepEqual(caps([...records, 1, 7, 3]), [0, 0], "an incomplete trailer is not read");
  assert.deepEqual(caps([...records, 1, 7, 1, 3]), [1, 3], "capabilities trailer must map to records in order");
  assert.deepEqual(caps([...records, 1, 7, 1, 3, 9, 9]), [1, 3], "bytes after the trailer are ignored");
  assert.deepEqual(boards([...records, 1, 7, 1, 3]), [1, 7], "capabilities must not move the board IDs");

  // TARGET_AUTH: [target_id:4][caps:1][challenge:16][fingerprint:4]
  const challenge = Array.from({ length: 16 }, (_, i) => 0x10 + i);
  const auth = (bytes: number[]) => parseTargetAuth(new DataView(Uint8Array.from(bytes).buffer));
  assert.deepEqual(auth([1, 2, 3, 4, 3, ...challenge, 0x10, 0x6f, 0x7a, 0xcf]), {
    targetId: 0x01020304,
    caps: 0x03,
    challenge: Uint8Array.from(challenge),
    fingerprint: Uint8Array.of(0x10, 0x6f, 0x7a, 0xcf),
  });
  assert.equal(auth(new Array(25).fill(0)), null, "all zero means not available");
  assert.equal(auth(new Array(24).fill(1)), null, "a short value means not available");
  assert.equal(CAP_AUTH, 0x02);
}

if (typeof process !== "undefined" && process.argv[1]?.endsWith("compatibility.test.ts")) {
  runCompatibilityTests();
  console.log("compatibility tests passed");
}

assert.ok(isNativeNotConnected(new Error("Not connected to device.")), "plugin rejection means the link dropped");
assert.ok(!isNativeNotConnected(new Error("Read timeout.")), "other GATT errors keep the link");

// Companion Bootloader radio ID comes from the advert name, not the (iOS-randomised) device ID.
assert.equal(companionRadioId("GDFU 0x6f90eba", false), "6F90EBA", "2026.12.2 hashed names");
assert.equal(companionRadioId("GDFU 0xAFEBEEF", false), "AFEBEEF");
assert.equal(companionRadioId("GDFU 0xc0ffee123456", false), "C0FFEE123456", "early Companion Bootloader builds");
assert.equal(companionRadioId("GDFU 0xAFEBEEF", true), null, "ESP32 proxies have file storage");
assert.equal(companionRadioId("GDFU 0xFEBEEF", false), null);
assert.equal(companionRadioId("GFSK DFU PROXY", false), null);
assert.equal(companionRadioId(null, false), null);
const all = () => true;
assert.equal(companionStartupProfile("3", all), 3);
assert.equal(companionStartupProfile(null, all), 2);
assert.equal(companionStartupProfile("junk", all), 2);
assert.equal(companionStartupProfile("3", (p) => p !== 3), 2);
// Proxy profile masks: the fallback must be in the supported set too.
const mask = (bits: number) => (p: number) => (bits & (1 << (p - 1))) !== 0;
assert.equal(companionStartupProfile(null, mask(0b111)), 2, "mask 0x07 keeps 868 MHz");
assert.equal(companionStartupProfile("1", mask(0b101)), 1, "a supported saved profile is kept");
assert.equal(companionStartupProfile(null, mask(0b101)), 1, "no 868 MHz: 433 MHz");
assert.equal(companionStartupProfile("2", mask(0b100)), 3, "unsupported saved profile, only 915 MHz left");
assert.equal(companionStartupProfile(null, mask(0)), null, "empty mask: no profile write");
assert.equal(companionStartupProfile("2", mask(0)), null);
assert.equal(companionStartupTxPower("17"), 17);
assert.equal(companionStartupTxPower("10"), 10);
assert.equal(companionStartupTxPower("22"), 22);
assert.equal(companionStartupTxPower(null), null, "nothing saved keeps the boot TX power");
assert.equal(companionStartupTxPower(""), null);
assert.equal(companionStartupTxPower("junk"), null);
assert.equal(companionStartupTxPower("9"), null, "below the proxy's range");
assert.equal(companionStartupTxPower("23"), null, "above the proxy's range");
assert.equal(companionStartupTxPower("12.5"), null);

// waitUntilDisconnected: true when the link drops, false at the timeout.
void (async () => {
  let connected = true;
  let slept = 0;
  const sleep = async (ms: number) => {
    slept += ms;
    if (slept >= 300) connected = false;
  };
  assert.equal(await waitUntilDisconnected(() => connected, 1500, sleep), true);
  assert.equal(slept, 300);
  slept = 0;
  assert.equal(await waitUntilDisconnected(() => true, 1500, sleep), false);
  assert.equal(slept, 1500);
})();

// A released proxy has no TARGET_AUTH characteristic: the web transport must still connect, and the
// app must see that the proxy has no support.
void (async () => {
  for (const hasAuth of [false, true]) {
    const server = {
      connected: true,
      getPrimaryService: async () => ({
        getCharacteristic: async (uuid: string) => {
          if (uuid === GDFU_CHAR_UUIDS.targetAuth && !hasAuth) throw new Error("NotFoundError");
          return { uuid };
        },
      }),
    };
    const device = { name: "GDFU 0x1", addEventListener: () => undefined, gatt: { connect: async () => server } };
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { bluetooth: { requestDevice: async () => device } },
    });
    const events = { onConnectionChanged: () => undefined, onStatus: () => undefined, onUnexpectedDisconnect: () => undefined };
    const ble = new GdfuBle(events, new WebBluetoothTransport(events));
    await ble.requestAndConnect();
    assert.equal(await ble.hasCharacteristic(GDFU_CHAR_UUIDS.targetAuth), hasAuth);
  }
})();
