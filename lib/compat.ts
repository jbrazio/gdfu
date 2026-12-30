import { BOARD_NAMES, PROFILE_LABEL, isTargetProfileCompatible, type DiscoveredTarget, type RadioConfig } from "./bluetooth";
import { packageKind, type FirmwareImage } from "./firmware";
import type { Message } from "./i18n";

/** Board and RF profile a GDFU bootloader was built for, read from its "GDFU-RF:b<board>:p<profile>" marker. */
export interface BootloaderMarker {
  board: number;
  profile: number;
}

const MARKER_PREFIX = new TextEncoder().encode("GDFU-RF:b");

/**
 * The marker the target itself checks at FINISH (gdfu-bootloader dfu_transport_radio.c), NUL-terminated
 * so "p1" never matches "p12". Only the bootloader part of the image counts. null = no GDFU bootloader
 * in the package (stock BLE, OTAFIX) or no bootloader at all.
 */
export function readBootloaderMarker(appData: Uint8Array, sdSize: number, blSize: number): BootloaderMarker | null {
  if (blSize === 0) {
    return null;
  }
  const bl = appData.subarray(sdSize, sdSize + blSize);
  outer: for (let i = 0; i + MARKER_PREFIX.length <= bl.length; i++) {
    for (let j = 0; j < MARKER_PREFIX.length; j++) {
      if (bl[i + j] !== MARKER_PREFIX[j]) {
        continue outer;
      }
    }
    const end = bl.indexOf(0, i);
    if (end < 0) {
      continue;
    }
    const tail = new TextDecoder().decode(bl.subarray(i + MARKER_PREFIX.length, end));
    const match = /^(\d+):p(\d+)$/.exec(tail);
    if (match) {
      return { board: Number(match[1]), profile: Number(match[2]) };
    }
  }
  return null;
}

/** True unless the package replaces the bootloader with one that has no radio DFU. */
export function bootloaderKeepsRadioDfu(appData: Uint8Array, sdSize: number, blSize: number): boolean {
  return blSize === 0 || readBootloaderMarker(appData, sdSize, blSize) !== null;
}

/**
 * Board slugs used in firmware file names by MeshCore, LusoFW, ZephCore, Meshtastic and gdfu-bootloader,
 * mapped to beacon board IDs. First match wins. XIAO and XIAO Sense share one firmware.
 * ponytail: hand-kept; add a row when gdfu-bootloader gains a board or a source renames its builds.
 */
export const FIRMWARE_BOARD_PATTERNS: ReadonlyArray<{ boards: number[]; pattern: RegExp }> = [
  { boards: [1], pattern: /heltec[_-]?(mesh[_-]node[_-])?t114/i },
  { boards: [2], pattern: /promicro/i },
  { boards: [3], pattern: /sense[_-]?cap[_-]solar|seeed[_-]solar|solar[_-]?p1/i },
  { boards: [4], pattern: /rak[_-]?3401/i },
  { boards: [5], pattern: /rak[_-]?4631/i },
  { boards: [6, 7], pattern: /xiao[_-]?nrf52/i },
  { boards: [8], pattern: /wio[_-]tracker[_-]l1/i },
  { boards: [10], pattern: /heltec[_-]?(mesh[_-]node[_-])?t096/i },
];

/** Beacon board IDs a firmware file name is built for; empty when the name is not recognised. */
export function firmwareBoards(name: string): number[] {
  return FIRMWARE_BOARD_PATTERNS.find(({ pattern }) => pattern.test(name))?.boards ?? [];
}

export type Compatibility =
  | { status: "match" }
  | { status: "unknown" }
  | { status: "mismatch"; reason: "board" | "band" | "bootloaderOnly"; expected: string; actual: string };

function boardName(board: number): string {
  return BOARD_NAMES[board] ?? String(board);
}

function bandName(profile: number): string {
  return PROFILE_LABEL[profile] ?? String(profile);
}

/**
 * Does this package fit the selected target? Bootloader packages are checked against the marker the
 * target enforces at FINISH; firmware packages only against the board slug in their file name. A target
 * reporting board 0 (old bootloader or proxy) cannot be checked by board.
 */
export function checkCompatibility(image: FirmwareImage, target: DiscoveredTarget): Compatibility {
  const kind = packageKind(image.manifest);
  if (kind === "bootloader") {
    return { status: "mismatch", reason: "bootloaderOnly", expected: "_s140", actual: "_nosd" };
  }
  if (kind !== "application") {
    const marker = readBootloaderMarker(image.appData, image.manifest.sdSize, image.manifest.blSize);
    if (!marker) {
      return { status: "unknown" };
    }
    if (target.board !== 0 && marker.board !== target.board) {
      return { status: "mismatch", reason: "board", expected: boardName(marker.board), actual: boardName(target.board) };
    }
    if (marker.profile !== target.profile) {
      return { status: "mismatch", reason: "band", expected: bandName(marker.profile), actual: bandName(target.profile) };
    }
    return target.board === 0 ? { status: "unknown" } : { status: "match" };
  }
  const boards = firmwareBoards(image.name);
  if (target.board === 0 || boards.length === 0) {
    return { status: "unknown" };
  }
  if (boards.includes(target.board)) {
    return { status: "match" };
  }
  return { status: "mismatch", reason: "board", expected: boardName(boards[0]), actual: boardName(target.board) };
}

/**
 * Whether FINISH must carry the force flag. The flag only matters to the target's own bootloader marker
 * check, so it is set for a bootloader package the user pushed past a board/band mismatch or one with no
 * radio DFU (downgrade). A firmware board mismatch is forced in the app alone; the target never checks it.
 */
export function forceFinish(image: FirmwareImage, compat: Compatibility): boolean {
  const { sdSize, blSize } = image.manifest;
  if (blSize === 0) {
    return false;
  }
  return compat.status === "mismatch" || !bootloaderKeepsRadioDfu(image.appData, sdSize, blSize);
}

/**
 * Whether the connected proxy sends the FINISH force flag to the target. A proxy that drops it makes the
 * target refuse the image with NACK 15, after its firmware is erased. `release` is RELEASE_VERSION, such as
 * "2026.12.1" from an ESP32 proxy or "gdfu-2026.12.4-rc4-fc668793" from a Companion Bootloader.
 * Only the ESP32 proxy has file storage, so any other answer, null included, gets the later Companion minimum.
 */
export function proxyCanForce(release: string | null, hasStorage: boolean | null): boolean {
  const match = /^(?:gdfu-)?(\d+)\.(\d+)\.(\d+)(?:-rc(\d+))?(?:-[0-9a-f]+)?(?:-dirty)?$/.exec(release ?? "");
  if (!match) {
    return false;
  }
  // A final version has no rc number and sorts after all of its rcs.
  const version = match.slice(1).map((part) => (part === undefined ? Infinity : Number(part)));
  const minimum = hasStorage ? [2026, 12, 1, Infinity] : [2026, 12, 4, 4];
  const differs = version.findIndex((part, i) => part !== minimum[i]);
  return differs < 0 || version[differs] > minimum[differs];
}

/**
 * Second-confirmation options for DfuSession. Firmware and non-GDFU bootloaders must not beacon after
 * the reboot; a GDFU bootloader (or a SoftDevice-only package, which keeps the installed GDFU bootloader)
 * must beacon again, with the board the new bootloader was built for when the package says which.
 */
export function sessionVerification(image: FirmwareImage): { expectBeacon: boolean; expectedBoard: number } {
  const kind = packageKind(image.manifest);
  if (kind === "application") {
    return { expectBeacon: false, expectedBoard: 0 };
  }
  if (kind === "softdevice") {
    return { expectBeacon: true, expectedBoard: 0 };
  }
  const marker = readBootloaderMarker(image.appData, image.manifest.sdSize, image.manifest.blSize);
  return { expectBeacon: marker !== null, expectedBoard: marker?.board ?? 0 };
}

/**
 * Why the update cannot start, or null. The package check comes first because it needs no target.
 * A bootloader without its SoftDevice is staged after the firmware for USB. Over radio the target
 * validates it at bank 0, so 2026.12.2/12.3 NACK 15 at FINISH and later builds NACK 8 at START.
 * Then come the target checks, an expired TTL or a band other than the proxy's active profile.
 * The proxy enforces both again over RF. Last, a forced update needs a proxy that sends the flag.
 */
export function updateBlocker(
  image: FirmwareImage | null,
  target: DiscoveredTarget | null,
  radio: RadioConfig | null,
  canForce: boolean,
): Message | null {
  if (image && packageKind(image.manifest) === "bootloader") {
    return { key: "errBootloaderOnlyUsb" };
  }
  if (!target) {
    return null;
  }
  if (target.ttlSeconds <= 0) {
    return { key: "targetExpired" };
  }
  if (radio && !isTargetProfileCompatible(target, radio)) {
    return { key: "profileMismatch", params: { target: target.profile, proxy: radio.profile } };
  }
  if (image && !canForce && forceFinish(image, checkCompatibility(image, target))) {
    return { key: "errProxyCannotForce" };
  }
  return null;
}
