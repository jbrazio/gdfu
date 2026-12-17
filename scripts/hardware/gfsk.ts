/**
 * Hardware harness: drives the app's real DfuSession, compatibility check and verification against a
 * GDFU proxy over BlueZ. Mirrors app/page.tsx handleStartDfu and the DfuSection result texts.
 *
 *   npx tsx scripts/hardware/gfsk.ts discover --proxy AA:BB:..
 *   npx tsx scripts/hardware/gfsk.ts profile --proxy AA:BB:.. 2
 *   npx tsx scripts/hardware/gfsk.ts flash --proxy AA:BB:.. --target 9216e985 <package.zip> [--yes] [--raw]
 *
 * --yes answers every confirm dialog; without it a dialog ends the run (like Cancel).
 * --raw skips the app's checks and sends the package as an app before this branch would (no force, no
 * beacon expectation), to reproduce the target's own NACKs.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import { BOARD_NAMES, GDFU_CHAR_UUIDS, GdfuBle, PROFILE_LABEL, parseDiscovery, parseRadioConfig, type DiscoveredTarget } from "@/lib/bluetooth";
import { bootloaderKeepsRadioDfu, checkCompatibility, forceFinish, sessionVerification } from "@/lib/compat";
import { DfuSession, type DfuProgress } from "@/lib/dfu";
import { packageKind, parseFirmwareZip } from "@/lib/firmware";
import { AppError, translate, type MessageKey, type Params } from "@/lib/i18n";
import { BleakTransport } from "./bleakTransport";

const t = (key: MessageKey, params: Params = {}): string => translate("en-GB", key, params);
const errorText = (error: unknown): string =>
  error instanceof AppError ? t(error.key, error.params) : error instanceof Error ? error.message : String(error);
const log = (...parts: unknown[]): void => console.log(new Date().toISOString().slice(11, 19), ...parts);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string): boolean => process.argv.includes(name);

async function discover(ble: GdfuBle): Promise<DiscoveredTarget[]> {
  const targets = parseDiscovery(await ble.readCharacteristic(GDFU_CHAR_UUIDS.discovery));
  for (const target of targets) {
    log(
      `target ${target.targetId.toString(16)} board ${target.board} (${BOARD_NAMES[target.board] ?? "?"})`,
      `profile ${target.profile} (${PROFILE_LABEL[target.profile] ?? "?"}) rssi ${target.rssi} ttl ${target.ttlSeconds}`,
    );
  }
  return targets;
}

async function main(): Promise<number> {
  const [command] = process.argv.slice(2);
  const proxy = arg("--proxy");
  if (!proxy) {
    throw new Error("--proxy <address> required");
  }
  const transport = new BleakTransport(proxy, { onUnexpectedDisconnect: () => log("proxy disconnected") });
  const ble = new GdfuBle({ onConnectionChanged: () => undefined, onStatus: () => undefined, onUnexpectedDisconnect: () => undefined }, transport);
  await ble.requestAndConnect();
  try {
    const radio = parseRadioConfig(await ble.readCharacteristic(GDFU_CHAR_UUIDS.radioConfig));
    log(`proxy ${proxy} profile ${radio?.profile} ${radio ? PROFILE_LABEL[radio.profile] : ""}`);

    if (command === "discover") {
      await discover(ble);
      return 0;
    }
    if (command === "profile") {
      const profile = Number(process.argv.filter((a) => /^\d$/.test(a)).at(-1));
      await ble.writeCharacteristic(GDFU_CHAR_UUIDS.radioConfig, new Uint8Array([profile]).buffer);
      const after = parseRadioConfig(await ble.readCharacteristic(GDFU_CHAR_UUIDS.radioConfig));
      log(`proxy now profile ${after?.profile}`);
      return after?.profile === profile ? 0 : 1;
    }
    if (command !== "flash") {
      throw new Error("command: discover | profile | flash");
    }

    const file = process.argv.slice(3).find((a) => a.endsWith(".zip"));
    const targetHex = arg("--target");
    if (!file || !targetHex) {
      throw new Error("flash needs <package.zip> and --target <hex id>");
    }
    const bytes = await readFile(file);
    const image = await parseFirmwareZip(path.basename(file), bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const kind = packageKind(image.manifest);
    log(`package ${image.name}: kind ${kind}, sd ${image.manifest.sdSize} bl ${image.manifest.blSize} app ${image.appData.length - image.manifest.sdSize - image.manifest.blSize}`);

    let target: DiscoveredTarget | undefined;
    for (let i = 0; i < 20 && !target; i += 1) {
      target = (await discover(ble)).find((entry) => entry.targetId === parseInt(targetHex, 16) && entry.ttlSeconds > 0);
      if (!target) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (!target) {
      throw new Error(`target ${targetHex} not beaconing`);
    }

    const raw = flag("--raw");
    let forceBootloader = false;
    let verification = { expectBeacon: false, expectedBoard: 0 };
    if (!raw) {
      // app/page.tsx `incompatibility` memo
      if (kind === "bootloader") {
        log(`BLOCKED (incompatibility): ${t("errBootloaderOnlyUsb")}`);
        return 3;
      }
      // app/page.tsx handleStartDfu
      const compat = checkCompatibility(image, target);
      log(`compatibility: ${JSON.stringify(compat)}`);
      if (compat.status === "mismatch") {
        const key = compat.reason === "band" ? "confirmBandMismatch" : "confirmBoardMismatch";
        log(`CONFIRM: ${t(key, { expected: compat.expected, actual: compat.actual })}`);
        if (!flag("--yes")) {
          log("answered Cancel");
          return 2;
        }
        log("answered OK");
      }
      const downgrade = !bootloaderKeepsRadioDfu(image.appData, image.manifest.sdSize, image.manifest.blSize);
      if (downgrade) {
        log(`CONFIRM: ${t("confirmBootloaderDowngrade")}`);
        if (!flag("--yes")) {
          log("answered Cancel");
          return 2;
        }
        log("answered OK");
      }
      forceBootloader = forceFinish(image, compat);
      verification = sessionVerification(image);
    }
    log(`session: forceBootloader ${forceBootloader} expectBeacon ${verification.expectBeacon} expectedBoard ${verification.expectedBoard}`);

    let last: DfuProgress | null = null;
    let lastPhase = "";
    const started = Date.now();
    const session = new DfuSession(ble, {
      target,
      initData: image.initData,
      appData: image.appData,
      sdSize: image.manifest.sdSize,
      blSize: image.manifest.blSize,
      forceBootloader,
      ...verification,
      onProgress: (value) => {
        last = value;
        if (value.phase !== lastPhase) {
          lastPhase = value.phase;
          log(`phase ${value.phase} confirmed ${value.confirmedBytes}/${value.totalBytes} validated ${value.validated}`);
        }
      },
    });
    await session.run().catch((error: unknown) => log(`session threw: ${errorText(error)}`));
    const result = last as DfuProgress | null;
    const elapsed = ((Date.now() - started) / 1000).toFixed(0);
    if (!result) {
      throw new Error("no progress reported");
    }
    // components/DfuSection.tsx result texts
    const bootloaderPackage = kind !== "application";
    const radioBootloader = verification.expectBeacon;
    log(`RESULT phase=${result.phase} validated=${result.validated} after ${elapsed}s`);
    if (result.validated) {
      log(`  [ok] ${t("verifyFlashOk")}`);
    }
    if (result.phase === "success") {
      log(`  [ok] ${t(!bootloaderPackage ? "verifyBootOk" : radioBootloader ? "verifyBootBootloaderOk" : "verifyBootNoBeacon")}`);
      log(`  ${t(!bootloaderPackage ? "dfuSuccess" : radioBootloader ? "dfuSuccessBootloader" : "dfuSuccessBootloaderNoRadio")}`);
      return 0;
    }
    if (result.phase === "unverified") {
      log(`  [?] ${t("verifyBootUnconfirmed")}`);
      log(`  ${t("dfuUnverifiedBootloader")}`);
      return 0;
    }
    if (result.validated) {
      log(`  [x] ${t("verifyBootFailed", { reason: errorText(result.error) })}`);
    } else {
      log(`  ERROR: ${errorText(result.error)}`);
    }
    return 1;
  } finally {
    await transport.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
