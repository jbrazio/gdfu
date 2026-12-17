import assert from "node:assert/strict";
import {
  crc16Nordic,
  parseFirmwareZip,
  FirmwareFormatError,
  decodeNativeDownload,
  isFirmwareSourceCurrent,
  endEllipsis,
  middleEllipsis,
  resetFirmwareSourceState,
  selectFirmwareDownloadTransport,
  splitFirmwareName,
  splitBoardRole,
  boardLabel,
  titleCase,
  fetchReleases,
  fetchMeshtasticReleases,
  pickReleases,
  getStableRelease,
  isRepeaterAsset,
  isGdfuRepeaterAsset,
  preferS140,
  packageKind,
  FIRMWARE_SOURCES,
  type DfuManifest,
} from "./firmware";

assert.ok(isRepeaterAsset("RAK_4631_repeater-2026.9.2-lusofw-6ad664c.zip"));
for (const name of ["RAK_4631_companion_radio_ble-2026.9.2.zip", "Heltec_t114_room_server-2026.9.2.zip", "Xiao_nrf52_sensor-2026.9.2.zip"]) {
  assert.ok(!isRepeaterAsset(name), name);
}
assert.ok(isGdfuRepeaterAsset("heltec_t114_repeater-2026.12.2-rc3-5a8c979b_433_nosd.zip"));
assert.ok(isGdfuRepeaterAsset("heltec_t114_bootloader-2026.12.1_433_nosd.zip"), "legacy GDFU name");
assert.ok(isGdfuRepeaterAsset("heltec_t114_repeater-2026.12.3_433_s140_6.1.1.zip"));
{
  const nosd = { name: "heltec_t114_repeater-2026.12.3_433_nosd.zip" };
  const s140 = { name: "heltec_t114_repeater-2026.12.3_433_s140_6.1.1.zip" };
  const old = { name: "heltec_t114_repeater-2026.12.1_868.zip" };
  assert.deepEqual(preferS140([nosd, s140]), [s140], "radio needs the SoftDevice package");
  assert.deepEqual(preferS140([old]), [old], "releases without _s140 keep every package");
  assert.ok(FIRMWARE_SOURCES.find((source) => source.id === "gdfu")!.load.toString().includes("preferS140"));
  const manifest: DfuManifest = { dfuVersion: 0.5, deviceType: 82, deviceRevision: 52840, applicationVersion: 0, softdeviceReq: [], firmwareCrc16: null, sdSize: 0, blSize: 0 };
  assert.equal(packageKind(manifest), "application");
  assert.equal(packageKind({ ...manifest, blSize: 40000 }), "bootloader");
  assert.equal(packageKind({ ...manifest, sdSize: 150000, blSize: 40000 }), "softdevice-bootloader");
  assert.equal(packageKind({ ...manifest, sdSize: 150000 }), "softdevice");
}
assert.ok(!isGdfuRepeaterAsset("proxy-heltec_t114-2026.12.2_nosd.zip"));
assert.ok(!isGdfuRepeaterAsset("heltec_t114_companion-2026.12.3_nosd.zip"));

assert.deepEqual(splitFirmwareName("RAK_4631_repeater-2026.9.2-lusofw-6ad664c.zip"), { board: "RAK 4631 Repeater", version: "2026.9.2", band: null });
assert.deepEqual(splitFirmwareName("Heltec_t114_repeater_v1.12.0-abc.zip"), { board: "Heltec T114 Repeater", version: "1.12.0", band: null });
assert.deepEqual(splitFirmwareName("custom_build.zip"), { board: "Custom Build", version: null, band: null });
assert.deepEqual(splitFirmwareName("heltec_t114_bootloader-2026.12.1_433_s140_6.1.1.zip"), { board: "Heltec T114 Bootloader", version: "2026.12.1", band: "433" });
assert.equal(boardLabel("heltec_t114_repeater-2026.12.3_868_s140_6.1.1.zip"), "Heltec T114 Repeater (868)");
assert.equal(boardLabel("heltec_t114_repeater-2026.12.2-rc3-5a8c979b_915_nosd.zip"), "Heltec T114 Repeater (915)");
assert.equal(boardLabel("heltec_t114_bootloader-2026.12.2-rc1_433_nosd.zip"), "Heltec T114 Bootloader (433)");
assert.equal(splitFirmwareName("heltec_t114_repeater-2026.12.2-rc3-5a8c979b_433_nosd.zip").version, "2026.12.2-rc3");
assert.equal(boardLabel("RAK_4631_repeater-2026.9.2.zip"), "RAK 4631 Repeater");
assert.equal(titleCase("promicro diy tcxo repeater bridge rs232"), "Promicro DIY TCXO Repeater Bridge RS232");
assert.deepEqual(splitBoardRole("Heltec T114 Without Display Repeater Bridge RS232"), { device: "Heltec T114 Without Display", role: "Bridge" });
assert.deepEqual(splitBoardRole("RAK 4631 Repeater"), { device: "RAK 4631", role: "Repeater" });
assert.deepEqual(splitBoardRole("Heltec T114 Companion Radio BLE"), { device: "Heltec T114", role: "Companion" });
assert.deepEqual(splitBoardRole("Heltec T114 Room Server"), { device: "Heltec T114", role: "Room Server" });
assert.deepEqual(splitBoardRole("Custom Build"), { device: "Custom Build", role: null });
for (const name of [
  "RAK_4631_repeater-2026.9.2-rc2-lusofw-6ad664c.zip",
  "RAK_4631_repeater-2026.9.2-rc2.zip",
]) {
  assert.deepEqual(splitFirmwareName(name), { board: "RAK 4631 Repeater", version: "2026.9.2-rc2", band: null });
}

/** Minimal stored/deflate ZIP builder mirroring the adafruit-nrfutil layout. */
function buildZip(entries: Array<{ name: string; data: Uint8Array; deflate?: boolean }>): ArrayBuffer {
  const u16 = (v: number): Uint8Array => new Uint8Array([v & 255, (v >> 8) & 255]);
  const u32 = (v: number): Uint8Array =>
    new Uint8Array([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]);
  const concat = (parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  };
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const header = concat([
      u32(0x04034b50),
      u16(20), // version needed
      u16(0), // flags
      u16(entry.deflate ? 8 : 0), // method
      u16(0), // mod time
      u16(0), // mod date
      u32(0), // crc32 (streamed layout; reader ignores it)
      u32(entry.data.length), // compressed
      u32(entry.data.length), // uncompressed
      u16(nameBytes.length),
      u16(0), // extra length
    ]);
    chunks.push(header, nameBytes, entry.data);
    central.push(
      concat([
        u32(0x02014b50),
        u16(20), // version made by
        u16(20), // version needed
        u16(0), // flags
        u16(entry.deflate ? 8 : 0), // method
        u16(0), // mod time
        u16(0), // mod date
        u32(0), // crc32
        u32(entry.data.length), // compressed
        u32(entry.data.length), // uncompressed
        u16(nameBytes.length),
        u16(0), // extra
        u16(0), // comment
        u16(0), // disk number
        u16(0), // internal attrs
        u32(0), // external attrs
        u32(offset), // local header offset
      ]),
      nameBytes,
    );
    offset += header.length + nameBytes.length + entry.data.length;
  }
  const centralStart = offset;
  const centralBytes = concat(central);
  chunks.push(
    centralBytes,
    concat([
      u32(0x06054b50),
      u16(0),
      u16(0),
      u16(entries.length),
      u16(entries.length),
      u32(centralBytes.length),
      u32(centralStart),
      u16(0),
    ]),
  );
  const out = concat(chunks);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

function makeManifest(
  deviceType = 82,
  deviceRevision = 65535,
  crc?: number,
  files: Record<string, unknown> = { bin_file: "firmware.bin", dat_file: "firmware.dat" },
): Uint8Array {
  const app = new TextEncoder().encode("firmware image bytes");
  const manifest = {
    manifest: {
      application: {
        ...files,
        init_packet_data: {
          application_version: 1,
          device_revision: deviceRevision,
          device_type: deviceType,
          firmware_crc16: crc ?? crc16Nordic(app),
          softdevice_req: [182],
        },
      },
      dfu_version: 0.5,
    },
  };
  return new TextEncoder().encode(JSON.stringify(manifest));
}

function makePackage(
  deviceType?: number,
  deviceRevision?: number,
  deflate?: boolean,
): ArrayBuffer {
  const app = new TextEncoder().encode("firmware image bytes");
  const dat = new TextEncoder().encode("init-packet");
  return buildZip([
    { name: "manifest.json", data: makeManifest(deviceType, deviceRevision) },
    { name: "firmware.dat", data: dat, deflate },
    { name: "firmware.bin", data: app, deflate },
  ]);
}

async function rejected(buffer: ArrayBuffer, why: string): Promise<void> {
  await assert.rejects(
    parseFirmwareZip("pkg.zip", buffer),
    (error: unknown) => error instanceof FirmwareFormatError,
    why,
  );
}

export function runFirmwareTests(): void {
  assert.equal(
    selectFirmwareDownloadTransport(true),
    "capacitor",
    "native firmware downloads must bypass WebView CORS with Capacitor HTTP",
  );
  assert.equal(
    selectFirmwareDownloadTransport(false),
    "fetch",
    "browser firmware downloads must retain fetch",
  );
  assert.deepEqual(
    [...new Uint8Array(decodeNativeDownload("UEsDBA=="))],
    [0x50, 0x4b, 0x03, 0x04],
    "Capacitor native HTTP base64 payloads must decode to ZIP bytes",
  );
  assert.equal(
    isFirmwareSourceCurrent("lusofw", "meshcore"),
    false,
    "release results from a previous source must not repopulate the new source",
  );
  assert.equal(
    middleEllipsis("abcdefghijklmnopqrstuvwxyz", 11),
    "abcd...wxyz",
    "long firmware file names must retain both useful ends",
  );
  assert.equal(middleEllipsis("firmware.zip", 20), "firmware.zip", "short names must remain unchanged");
  assert.equal(
    endEllipsis("abcdefghijklmnopqrstuvwxyz.zip", 12),
    "abcd... .zip",
    "long firmware names must keep the extension readable",
  );
  resetFirmwareSourceState();
}

async function runFirmwarePackageTests(): Promise<void> {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify([
      { id: 3, tag_name: "v2.0.0-rc2", name: null, published_at: "2026-11-20", prerelease: true, assets: [] },
      { id: 2, tag_name: "v1.9.0", name: null, published_at: "2026-11-19", prerelease: false, assets: [] },
      { id: 1, tag_name: "v1.8.0", name: null, published_at: "2026-11-18", prerelease: false, assets: [] },
    ].map((release) => ({ ...release, assets: [
      { id: release.id, name: `repeater-${release.tag_name}.zip`, size: 1, browser_download_url: "https://example.com/firmware.zip" },
    ] }))));
    const releases = await fetchReleases("example/firmware", () => true);
    assert.deepEqual(releases.map((release) => release.prerelease), [true, false, false]);
    assert.equal(getStableRelease(releases)?.tagName, "v1.9.0", "skip a newer prerelease when selecting stable");
    assert.equal(getStableRelease(releases.slice(1))?.tagName, "v1.9.0");
    assert.equal(getStableRelease(releases.slice(0, 1)), undefined, "prereleases must never receive the stable badge");
    assert.equal(getStableRelease([]), undefined);

    globalThis.fetch = async () => new Response(JSON.stringify([
      { id: 5, tag_name: "room-server-v1.18.0", published_at: "2026-11-25", prerelease: false, assets: [
        { id: 50, name: "Heltec_t114_room_server-v1.18.0.zip", size: 1, browser_download_url: "https://example.com/room.zip" },
      ] },
      { id: 4, tag_name: "repeater-v1.19.0-rc2", published_at: "2026-11-24", prerelease: true, assets: [
        { id: 40, name: "Heltec_t114_repeater-v1.19.0-rc2.zip", size: 1, browser_download_url: "https://example.com/rc.zip" },
      ] },
      { id: 3, tag_name: "companion-v1.18.0", published_at: "2026-11-23", prerelease: false, assets: [] },
      { id: 2, tag_name: "repeater-v1.18.0", published_at: "2026-11-22", prerelease: false, assets: [
        { id: 20, name: "Heltec_t114_repeater-v1.18.0.zip", size: 1, browser_download_url: "https://example.com/stable.zip" },
      ] },
      { id: 1, tag_name: "repeater-v1.17.0", published_at: "2026-11-21", prerelease: false, assets: [
        { id: 10, name: "Heltec_t114_repeater-v1.17.0.bin", size: 1, browser_download_url: "https://example.com/old.bin" },
      ] },
    ]));
    const repeaterReleases = await fetchReleases("meshcore-dev/MeshCore", isRepeaterAsset);
    assert.deepEqual(repeaterReleases.map((release) => release.tagName), ["repeater-v1.19.0-rc2", "repeater-v1.18.0"]);
    assert.equal(getStableRelease(repeaterReleases)?.tagName, "repeater-v1.18.0");

    // Meshtastic: 5 newest with at least one stable, newest first; GDFU boards only; unmirrored skipped.
    const mt = [
      ["v2.8.4.aaa", true, "2026-12-06"], ["v2.8.3.bbb", true, "2026-11-30"], ["v2.8.2.ccc", true, "2026-11-04"],
      ["v2.8.1.ddd", true, "2026-10-01"], ["v2.8.0.eee", true, "2026-09-01"], ["v2.7.26.fff", false, "2026-06-24"],
      ["v2.7.25.ggg", true, "2026-06-10"], ["v2.7.15.hhh", false, "2025-11-19"],
    ].map(([tag, prerelease, date], id) => ({ id, tag_name: tag, name: null, published_at: date, prerelease, assets: [] }));
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.github.com")) return new Response(JSON.stringify([...mt].reverse()));
      if (url.includes("2.8.2.ccc")) return new Response("", { status: 404 });
      return new Response(JSON.stringify({ targets: [{ board: "heltec-mesh-node-t114", platform: "nrf52840" }, { board: "heltec-v3", platform: "esp32s3" }, { board: "t-echo", platform: "nrf52840" }] }));
    };
    const r = (prerelease: boolean, id: number) => ({ id, prerelease });
    const ids = (list: { id: number }[]) => list.map((release) => release.id);
    assert.deepEqual(ids(pickReleases([r(false, 1), r(true, 2), r(true, 3), r(true, 4), r(true, 5), r(true, 6)])), [1, 2, 3, 4, 5], "5 newest when a stable is among them");
    assert.deepEqual(ids(pickReleases([r(true, 1), r(true, 2), r(true, 3), r(true, 4), r(true, 5), r(true, 6), r(false, 7)])), [1, 2, 3, 4, 7], "last slot goes to the newest stable");
    assert.deepEqual(ids(pickReleases([r(true, 1), r(true, 2)])), [1, 2], "no stable: just the newest");
    const meshtastic = await fetchMeshtasticReleases();
    assert.deepEqual(meshtastic.map((release) => release.tagName), ["v2.8.4.aaa", "v2.8.3.bbb", "v2.8.1.ddd", "v2.8.0.eee", "v2.7.26.fff"]);
    assert.deepEqual(meshtastic[0].assets.map((asset) => asset.downloadUrl), [
      "https://raw.githubusercontent.com/meshtastic/meshtastic.github.io/master/firmware-2.8.4.aaa/firmware-heltec-mesh-node-t114-2.8.4.aaa-ota.zip",
    ]);
    assert.deepEqual(splitFirmwareName(meshtastic[0].assets[0].name), { board: "Heltec-Mesh-Node-T114", version: "2.8.4", band: null });
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Accepted profile: stored entries, device type 82, revision 65535.
  const image = await parseFirmwareZip("pkg.zip", makePackage());
  assert.equal(image.manifest.deviceType, 82);
  assert.equal(image.manifest.deviceRevision, 65535);
  assert.equal(image.sizeBytes, "firmware image bytes".length);

  // SoftDevice + bootloader package: unlock revision 52840, sizes must split the image.
  const sdBl = (revision: number, sdSize: number, blSize: number) =>
    buildZip([
      {
        name: "manifest.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            manifest: {
              dfu_version: 0.5,
              softdevice_bootloader: {
                bin_file: "sd_bl.bin",
                dat_file: "sd_bl.dat",
                sd_size: sdSize,
                bl_size: blSize,
                init_packet_data: {
                  device_revision: revision,
                  device_type: 82,
                  firmware_crc16: crc16Nordic(new TextEncoder().encode("firmware image bytes")),
                  softdevice_req: [65534],
                },
              },
            },
          }),
        ),
      },
      { name: "sd_bl.dat", data: new TextEncoder().encode("init-packet") },
      { name: "sd_bl.bin", data: new TextEncoder().encode("firmware image bytes") },
    ]);
  const sdBlImage = await parseFirmwareZip("sd_bl.zip", sdBl(52840, 12, 8));
  assert.equal(sdBlImage.manifest.sdSize, 12);
  assert.equal(sdBlImage.manifest.blSize, 8);
  assert.equal(image.manifest.sdSize + image.manifest.blSize, 0);
  await rejected(sdBl(65535, 12, 8), "SD/BL package needs the unlock revision");
  await rejected(sdBl(52840, 12, 4), "SD/BL sizes must cover the image exactly");
  await rejected(makePackage(82, 52840), "app package must not use the unlock revision");

  await rejected(makePackage(82, 0), "revision 0 must be rejected");
  await rejected(makePackage(82, 1), "revision 1 must be rejected");
  await rejected(makePackage(83, 65535), "unknown device type must be rejected");
  await rejected(makePackage(82, 65535, true), "deflated required entries must be rejected");

  // Strict entry set: exactly manifest.json, firmware.dat, firmware.bin.
  const app = new TextEncoder().encode("firmware image bytes");
  const dat = new TextEncoder().encode("init-packet");
  const required = [
    { name: "manifest.json", data: makeManifest() },
    { name: "firmware.dat", data: dat },
    { name: "firmware.bin", data: app },
  ];
  await rejected(
    buildZip([...required, { name: "firmware.bin", data: app }]),
    "a duplicate required entry must be rejected",
  );
  await rejected(
    buildZip([...required, { name: "README.txt", data: dat }]),
    "an extra entry must be rejected",
  );
  await rejected(
    buildZip([...required, { name: "dir/", data: new Uint8Array(0) }]),
    "a directory entry must be rejected",
  );
  await rejected(
    buildZip([{ name: "sub/manifest.json", data: makeManifest() }, required[1], required[2]]),
    "a path-bearing name must be rejected",
  );
  await rejected(
    buildZip([{ name: "..\\firmware.bin", data: app }, required[0], required[1]]),
    "a backslash path must be rejected",
  );

  // Names come from the manifest: zephyr.* and custom names are accepted.
  const named = (files: Record<string, unknown>) => makeManifest(82, 65535, undefined, files);
  const zephyr = await parseFirmwareZip(
    "zephyr.zip",
    buildZip([
      { name: "manifest.json", data: named({ bin_file: "zephyr.bin", dat_file: "zephyr.dat" }) },
      { name: "zephyr.bin", data: app },
      { name: "zephyr.dat", data: dat },
    ]),
  );
  assert.equal(zephyr.sizeBytes, app.length);
  const custom = await parseFirmwareZip(
    "custom.zip",
    buildZip([
      { name: "manifest.json", data: named({ bin_file: "app.bin", dat_file: "app.dat" }) },
      { name: "app.dat", data: dat },
      { name: "app.bin", data: app },
    ]),
  );
  assert.deepEqual(custom.appData, app);
  assert.deepEqual(custom.initData, dat);

  const appFiles = { bin_file: "app.bin", dat_file: "app.dat" };
  const packageError = async (manifest: Uint8Array, rest: Array<{ name: string; data: Uint8Array }>, why: string) =>
    assert.rejects(
      parseFirmwareZip("pkg.zip", buildZip([{ name: "manifest.json", data: manifest }, ...rest])),
      (error: unknown) => error instanceof FirmwareFormatError && error.key === "errPackageEntries",
      why,
    );
  const fw = [{ name: "firmware.dat", data: dat }, { name: "firmware.bin", data: app }];
  const appPair = [{ name: "app.dat", data: dat }, { name: "app.bin", data: app }];
  await packageError(named(appFiles), fw, "manifest names app.* but zip has firmware.*");
  await packageError(named({ bin_file: "app.dat", dat_file: "app.dat" }), appPair, "dat_file equal to bin_file");
  await packageError(named({ bin_file: "manifest.json", dat_file: "app.dat" }), [appPair[0], { name: "x", data: app }], "bin_file equal to manifest.json");
  await packageError(named({ bin_file: "app.bin" }), appPair, "missing dat_file");
  await packageError(named({ bin_file: "app.bin", dat_file: 1 }), appPair, "non-string dat_file");
  await packageError(named(appFiles), [...appPair, { name: "readme.txt", data: dat }], "unrelated 4th entry");
  await packageError(named(appFiles), [{ name: "app.dat", data: new Uint8Array(0) }, appPair[1]], "empty dat entry");
  // Raw manifest text the proxy's plain scanner would reject but JSON.parse accepts.
  const rawManifest = (text: string) => new TextEncoder().encode(text);
  const body = (files: string) =>
    `{"manifest":{"application":{${files},"init_packet_data":{"device_type":82,"device_revision":65535,"application_version":1,"firmware_crc16":${crc16Nordic(app)},"softdevice_req":[182]}},"dfu_version":0.5}}`;
  await parseFirmwareZip("raw.zip", buildZip([
    { name: "manifest.json", data: rawManifest(body('"bin_file" : "app.bin","dat_file":"app.dat"')) },
    ...appPair,
  ]));
  await packageError(rawManifest(body('"bin_file":"app\\u002ebin","dat_file":"app.dat"')), appPair, "escape in bin_file");
  await packageError(rawManifest(body('"bin_file":"app.bin","dat_file":"app.dat","dat_file":"app.dat"')), appPair, "duplicate dat_file key");
  await packageError(rawManifest(body('"bin_file":"app.bin","bin_file":"app.bin","dat_file":"app.dat"')), appPair, "duplicate bin_file key");
  await packageError(named({ bin_file: "app.bin", dat_file: "" }), [{ name: "", data: dat }, appPair[1]], "empty dat_file");
  await packageError(named({ bin_file: "", dat_file: "app.dat" }), [appPair[0], { name: "", data: app }], "empty bin_file");

  const badName = buildZip([{ name: "manifest.json", data: named(appFiles) }, ...appPair]);
  new Uint8Array(badName)[30 + "manifest.json".length - 1] = 0xff; // invalid UTF-8 in the entry name
  await assert.rejects(
    parseFirmwareZip("bad.zip", badName),
    (error: unknown) => error instanceof FirmwareFormatError && error.key === "errPackageEntries",
    "invalid UTF-8 entry name",
  );
  const badManifest = new Uint8Array([0x7b, 0xff, 0x7d]);
  await assert.rejects(
    parseFirmwareZip("bad.zip", buildZip([{ name: "manifest.json", data: badManifest }, ...appPair])),
    (error: unknown) => error instanceof FirmwareFormatError && error.key === "errManifestJson",
    "invalid UTF-8 manifest",
  );

  const long = "a".repeat(59);
  await parseFirmwareZip("long.zip", buildZip([
    { name: "manifest.json", data: named({ bin_file: `${long}.bin`, dat_file: `${long}.dat` }) },
    { name: `${long}.dat`, data: dat },
    { name: `${long}.bin`, data: app },
  ]));
  const tooLong = "a".repeat(64);
  await packageError(named({ bin_file: `${tooLong}.bin`, dat_file: "app.dat" }), [appPair[0], { name: `${tooLong}.bin`, data: app }], "name over 63 bytes");
}

if (typeof process !== "undefined" && process.argv[1]?.endsWith("firmware.test.ts")) {
  void runFirmwarePackageTests().then(
    () => {
      runFirmwareTests();
      console.log("firmware tests passed");
    },
    (error) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
