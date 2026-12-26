/**
 * GDFU DFU session driver: drives the proxy through the exact sequence the
 * hardware-verified Python client (scripts/flasher_async.py) uses:
 *
 *   ABORT (clear stale session) -> SELECT_TARGET (retry while discovery
 *   repopulates) -> START_DFU (Nordic start packet, LE) -> wait STREAMING ->
 *   INIT (first DATA write, with response) -> stream 192-byte chunks
 *   (without response, 8-chunk flow window keyed on confirmedBytes) ->
 *   FINISH_DFU -> boot verify (wait out the target's reboot window; the
 *   MAC-derived beacon ID must stay gone — re-appearance means the image
 *   did not start).
 *
 * Progress and flow control use STATUS notifications. This matches the
 * hardware-verified Python client and immediately refills the proxy queue after
 * each RF ACK without adding GATT-read latency.
 */

import { AppError, type Message, type MessageKey } from "@/lib/i18n";
import {
  BOARD_NAMES,
  GDFU_CHAR_UUIDS,
  GdfuBle,
  ProxyState,
  parseDiscovery,
  parseTargetAuth,
  type DiscoveredTarget,
  type ProxyStatusFrame,
  type TargetAuth,
} from "./bluetooth";

/** Matches GDFU_MAX_PAYLOAD on the proxy and docs/PROTOCOL_DFU_GFSK.md RF payload bound. */
export const CHUNK_SIZE = 192;
/** Proxy buffers 8 RF chunks (docs/PROTOCOL_BLE.md flow-control section). */
export const MAX_QUEUE_CHUNKS = 8;
const STATUS_FALLBACK_POLL_MS = 250;
/** Boot-verify budget: reboot window + beacon interval + image boot margin. */
export const BOOT_VERIFY_TIMEOUT_MS = 20000;
/** Bootloader update: reboot window + SoftDevice swap + bootloader copy + beacons. */
export const BOOTLOADER_VERIFY_TIMEOUT_MS = 60000;
const DISCOVERY_POLL_MS = 1000;
/** Two 5 s beacon intervals: a target sends no beacons during a session, so its entry can expire. */
const BEACON_WAIT_MS = 10000;

/** Nordic dfu_start_packet_t, packed little-endian "<B3xIII" (flasher). */
export function encodeStartPayload(appSize: number, sdSize = 0, blSize = 0): ArrayBuffer {
  const buffer = new ArrayBuffer(16);
  const view = new DataView(buffer);
  if (sdSize || blSize) {
    // SoftDevice (0x01) and/or bootloader (0x02); never combined with an app.
    view.setUint8(0, (sdSize ? 0x01 : 0) | (blSize ? 0x02 : 0));
    view.setUint32(4, sdSize, true);
    view.setUint32(8, blSize, true);
    return buffer;
  }
  view.setUint8(0, 0x04); // application-only update mode
  // Word-aligned size: the final chunk is 0xFF-padded to a flash word.
  view.setUint32(12, (appSize + 3) & ~3, true); // application size
  return buffer;
}

/** FINISH_DFU flags bit: activate a bootloader that is not a GFSK build. */
export const FINISH_FORCE_BOOTLOADER = 0x01;

export function encodeCommand(command: number, payload?: ArrayBuffer): ArrayBuffer {
  const body = payload ?? new ArrayBuffer(0);
  const buffer = new ArrayBuffer(1 + body.byteLength);
  new Uint8Array(buffer)[0] = command;
  new Uint8Array(buffer, 1).set(new Uint8Array(body));
  return buffer;
}

export const Command = {
  SelectTarget: 0x01,
  StartDfu: 0x02,
  Abort: 0x03,
  ResetRadio: 0x04,
  FinishDfu: 0x05,
  /** Companion Bootloader only: leave the bootloader and start the radio's own firmware. */
  RebootToApp: 0x06,
} as const;

/** Word-align the final chunk with 0xFF padding exactly like the flasher. */
function alignChunk(bytes: Uint8Array): Uint8Array {
  if (bytes.length % 4 === 0) {
    return bytes;
  }
  const aligned = new Uint8Array(bytes.length + (4 - (bytes.length % 4)));
  aligned.set(bytes);
  aligned.fill(0xff, bytes.length);
  return aligned;
}

export type DfuPhase =
  | "idle"
  | "selecting"
  | "starting"
  | "init"
  | "streaming"
  | "finishing"
  /** FINISH acknowledged (image validated in flash); waiting for the reboot check. */
  | "verifying"
  | "success"
  /** Validated in flash, but a forced update's reboot cannot be confirmed over radio. */
  | "unverified"
  | "failed"
  | "cancelled";

/** Progress snapshot surfaced to the UI on every poll tick. */
export interface DfuProgress {
  phase: DfuPhase;
  bleDeliveredBytes: number;
  confirmedBytes: number;
  totalBytes: number;
  /** First confirmation: the target ACKed FINISH, so CRC16 (and marker, unless forced) passed in flash. */
  validated: boolean;
  /** START was sent, now or by an earlier session (alreadyErased), so the firmware may be erased. */
  startSent: boolean;
  /**
   * What this session flashes, fixed at its start. The result text uses these values, so it does
   * not change when the user selects another file afterwards.
   */
  bootloaderUpdate: boolean;
  /** The package carries a GDFU bootloader that must beacon again after the reboot. */
  expectBeacon: boolean;
  /** Failure cause (AppError when known); render with useErrorText. */
  error: unknown;
}

/** Result text for a finished session. It reads only the session's own progress, never the selected file. */
export function resultMessages(progress: Pick<DfuProgress, "bootloaderUpdate" | "expectBeacon">): {
  bootOk: MessageKey;
  success: MessageKey;
} {
  if (!progress.bootloaderUpdate) {
    return { bootOk: "verifyBootOk", success: "dfuSuccess" };
  }
  // A GDFU bootloader beacons again after the update; OTAFIX or stock BLE never does.
  return progress.expectBeacon
    ? { bootOk: "verifyBootBootloaderOk", success: "dfuSuccessBootloader" }
    : { bootOk: "verifyBootNoBeacon", success: "dfuSuccessBootloaderNoRadio" };
}

/** Protocol error code as a translatable message (dfuErr0–15). */
export function errorText(code: number): Message {
  return code >= 0 && code <= 15
    ? { key: `dfuErr${code}` as MessageKey }
    : { key: "errUnknown", params: { code } };
}

/**
 * Bootloaders before code 14 NACK every rejected START with code 2, mostly
 * because a failed run's session is still open (30 s idle timeout). The app
 * already blocks real profile mismatches before START, so say that instead.
 */
export function startErrorText(code: number): Message {
  return code === 2 ? errorText(14) : errorText(code);
}

export interface DfuSessionOptions {
  target: DiscoveredTarget;
  /** Nordic init packet (device type, SoftDevice list, image CRC16). */
  initData: Uint8Array;
  /** Image bytes (word-aligned tail applied per chunk). */
  appData: Uint8Array;
  /** SoftDevice/bootloader split of appData; omitted for an application. */
  sdSize?: number;
  blSize?: number;
  /** Skip the target's marker check at FINISH (user-confirmed downgrade or board/band mismatch). */
  forceBootloader?: boolean;
  /**
   * Second confirmation for a bootloader package: true when the package carries a GDFU bootloader
   * that must beacon again after the reboot; false for firmware and non-GDFU bootloaders, which must not.
   */
  expectBeacon?: boolean;
  /** Board ID the returning beacon must carry (from the package marker); 0 = don't check. */
  expectedBoard?: number;
  /** An earlier session sent START to this target and no firmware update has succeeded since. */
  alreadyErased?: boolean;
  onProgress: (progress: DfuProgress) => void;
  /** Test seam: how long to wait for a beacon before SELECT (default 10 s). */
  beaconWaitMs?: number;
  /** Test seam: budget for the post-FINISH boot verify (default 20 s). */
  bootVerifyTimeoutMs?: number;
}

export class DfuFailure extends AppError {}
export class DfuCancelledError extends Error {}
/** Thrown inside a retired session to unwind it without touching the link. */
class DfuRetiredError extends Error {}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function u32be(value: number): ArrayBuffer {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setUint32(0, value, false);
  return buffer;
}

/**
 * Selects a target outside a session and reads its last beacon, so the target list can compare the
 * fingerprint. Null when the proxy does not have the data in time.
 */
export async function probeTargetAuth(
  ble: GdfuBle,
  targetId: number,
  attempts = 10,
  waitMs = 200,
): Promise<TargetAuth | null> {
  await ble.writeCharacteristic(GDFU_CHAR_UUIDS.command, encodeCommand(Command.SelectTarget, u32be(targetId)));
  for (let i = 0; i < attempts; i += 1) {
    const auth = parseTargetAuth(await ble.readCharacteristic(GDFU_CHAR_UUIDS.targetAuth));
    if (auth?.targetId === targetId) {
      return auth;
    }
    await sleep(waitMs);
  }
  return null;
}

/** Copy a byte range into a standalone ArrayBuffer for GATT writes. */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.length);
  new Uint8Array(out).set(bytes);
  return out;
}

export class DfuSession {
  private cancelled = false;
  private retired = false;
  private unsubscribeStatus: (() => Promise<void> | void) | null = null;
  private statusFrames: ProxyStatusFrame[] = [];
  private statusChanged: (() => void) | null = null;

  constructor(
    private readonly ble: GdfuBle,
    private readonly options: DfuSessionOptions,
  ) {
    this.startSent = options.alreadyErased ?? false;
  }

  /** Set just before START is written; the target erases its firmware before it sends the ACK. */
  private startSent: boolean;

  /** Set once the target ACKs FINISH; every later snapshot (success or failure) carries it. */
  private validated = false;

  /** Set just before FINISH is written; from then on the target may accept the image at any moment. */
  private finishSent = false;

  /**
   * Stop the transfer. Ignored once FINISH is sent: the target can accept the image before its ACK
   * arrives, and ABORT cannot undo that. To stop the reboot check on disconnect, use retire().
   */
  cancel(): void {
    if (!this.finishSent) {
      this.cancelled = true;
    }
  }

  /**
   * Detach the session for good when its connection is reset or dropped, at any phase. A retired
   * session sends no more commands, polls no more DISCOVERY and reports no progress. It cannot touch
   * a later connection or transfer that reuses the same BLE object.
   */
  retire(): void {
    if (this.retired) {
      return;
    }
    this.retired = true;
    this.statusChanged?.();
    this.statusChanged = null;
    void this.releaseStatus();
  }

  /** The link, or a throw once the session is retired. Every BLE operation goes through here. */
  private get link(): GdfuBle {
    if (this.retired) {
      throw new DfuRetiredError();
    }
    return this.ble;
  }

  private async releaseStatus(): Promise<void> {
    const unsubscribe = this.unsubscribeStatus;
    this.unsubscribeStatus = null;
    try {
      await unsubscribe?.();
    } catch {
      // Disconnect may already have removed the notification subscription.
    }
  }

  private progress(
    phase: DfuPhase,
    confirmedBytes: number,
    bleDeliveredBytes: number,
    error: unknown = null,
  ): void {
    if (this.retired) {
      return;
    }
    this.options.onProgress({
      phase,
      bleDeliveredBytes,
      confirmedBytes,
      totalBytes: this.options.appData.length,
      validated: this.validated,
      startSent: this.startSent,
      bootloaderUpdate: (this.options.sdSize ?? 0) > 0 || (this.options.blSize ?? 0) > 0,
      expectBeacon: this.options.expectBeacon ?? false,
      error,
    });
  }

  private throwIfCancelled(): void {
    if (this.retired) {
      throw new DfuRetiredError();
    }
    if (this.cancelled) {
      throw new DfuCancelledError();
    }
  }

  private onStatus(frame: ProxyStatusFrame): void {
    this.statusFrames.push(frame);
    this.statusChanged?.();
    this.statusChanged = null;
  }

  /** Wait for a STATUS notification matching predicate, terminal error, or timeout. */
  private async waitForStatus(
    predicate: (frame: ProxyStatusFrame) => boolean,
    timeoutMs: number,
  ): Promise<ProxyStatusFrame | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      this.throwIfCancelled();
      const frame = this.statusFrames.shift();
      if (frame) {
        if (frame.state === ProxyState.Error || predicate(frame)) {
          return frame;
        }
        continue;
      }
      await Promise.race([
        new Promise<void>((resolve) => {
          this.statusChanged = resolve;
        }),
        sleep(Math.min(STATUS_FALLBACK_POLL_MS, Math.max(0, deadline - Date.now()))),
      ]);
      if (this.statusFrames.length === 0) {
        const polled = await this.link.readStatus();
        if (polled) {
          this.onStatus(polled);
        }
      }
    }
    return null;
  }

  async run(): Promise<void> {
    const { target, initData, appData, sdSize = 0, blSize = 0 } = this.options;
    // A SoftDevice/bootloader update leaves no app, so success is the new
    // bootloader beaconing again rather than the beacon staying gone.
    const bootloaderUpdate = sdSize > 0 || blSize > 0;
    const expectBeacon = this.options.expectBeacon ?? false;
    const totalBytes = appData.length;
    try {
      // Kept on the session so retire() can drop it; if retire() ran while subscribing,
      // the next link access throws and `finally` drops it instead.
      this.unsubscribeStatus = await this.link.subscribeStatus((frame) => this.onStatus(frame));
      // 1. Clear any stale session so SELECT_TARGET is accepted.
      this.progress("selecting", 0, 0);
      await this.link.writeCharacteristic(GDFU_CHAR_UUIDS.command, encodeCommand(Command.Abort));
      const idle = await this.waitForStatus(
        (frame) => frame.state === ProxyState.Idle && frame.lastError === 0,
        5000,
      );
      if (!idle || idle.state !== ProxyState.Idle) {
        throw new DfuFailure(
          idle ? "errProxyNotIdle" : "errProxyUnreachable",
        );
      }

      // 2. Select target. The requested target may have rebooted since
      //    discovery and gone silent for good (bootloader session over). Before
      //    selecting, re-read DISCOVERY until the target is live (TTL > 0).
      //    Just after a cancelled session the next beacon can be 5 s away; if
      //    none arrives, fail with the reason instead of hammering SELECT.
      const beaconDeadline = Date.now() + (this.options.beaconWaitMs ?? BEACON_WAIT_MS);
      while (
        !parseDiscovery(await this.link.readCharacteristic(GDFU_CHAR_UUIDS.discovery)).some(
          (entry) => entry.targetId === target.targetId && entry.ttlSeconds > 0,
        )
      ) {
        this.throwIfCancelled();
        const remainingMs = beaconDeadline - Date.now();
        if (remainingMs <= 0) {
          throw new DfuFailure(
            "errTargetGone",
            { id: `0x${target.targetId.toString(16).padStart(8, "0")}` },
          );
        }
        await sleep(Math.min(DISCOVERY_POLL_MS, remainingMs));
        this.throwIfCancelled();
      }
      let selected = false;
      for (let attempt = 0; attempt < 12 && !selected; attempt += 1) {
        this.throwIfCancelled();
        await this.link.writeCharacteristic(
          GDFU_CHAR_UUIDS.command,
          encodeCommand(Command.SelectTarget, u32be(target.targetId)),
        );
        const frame = await this.waitForStatus(
          (status) =>
            status.state === ProxyState.Idle ||
            status.state === ProxyState.Streaming ||
            status.state === ProxyState.Error,
          3000,
        );
        if (frame && frame.state !== ProxyState.Error) {
          selected = true;
        } else {
          await sleep(500);
        }
      }
      if (!selected) {
        throw new DfuFailure(
          "errTargetNotSelectable",
          { id: `0x${target.targetId.toString(16).padStart(8, "0")}` },
        );
      }

      // 3. START_DFU with Nordic start packet; target erases flash.
      this.startSent = true;
      this.progress("starting", 0, 0);
      await this.link.writeCharacteristic(
        GDFU_CHAR_UUIDS.command,
        encodeCommand(Command.StartDfu, encodeStartPayload(totalBytes, sdSize, blSize)),
      );
      const streaming = await this.waitForStatus(
        (frame) => frame.state === ProxyState.Streaming,
        25000,
      );
      if (!streaming || streaming.state !== ProxyState.Streaming) {
        throw streaming ? new DfuFailure("errStartFailed", { reason: startErrorText(streaming.lastError) }) : new DfuFailure("errStartTimeout");
      }

      // 4. INIT packet: first DATA write, with response, wait for confirm.
      this.progress("init", 0, 0);
      await this.link.writeCharacteristic(GDFU_CHAR_UUIDS.dataStream, toArrayBuffer(initData));
      const initAck = await this.waitForStatus(
        (frame) => frame.confirmedBytes >= initData.byteLength,
        5000,
      );
      if (!initAck || initAck.state === ProxyState.Error) {
        throw initAck ? new DfuFailure("errInitRejected", { reason: errorText(initAck.lastError) }) : new DfuFailure("errInitNoAck");
      }
      const baseConfirmed = initData.byteLength;

      // 5. Stream chunks with the 8-chunk proxy flow window.
      let sentBytes = 0;
      let confirmed = baseConfirmed;
      await this.link.setWriteQueueEnabled(false);
      try {
        this.progress("streaming", baseConfirmed, 0);
        while (confirmed - baseConfirmed < totalBytes) {
          this.throwIfCancelled();
          const burst: Promise<void>[] = [];
          while (
            sentBytes < totalBytes &&
            sentBytes - (confirmed - baseConfirmed) < MAX_QUEUE_CHUNKS * CHUNK_SIZE
          ) {
            const end = Math.min(sentBytes + CHUNK_SIZE, totalBytes);
            const chunk = alignChunk(appData.subarray(sentBytes, end));
            burst.push(
              this.link.writeCharacteristic(
                GDFU_CHAR_UUIDS.dataStream,
                toArrayBuffer(chunk),
                true,
              ),
            );
            sentBytes = end;
          }
          await Promise.all(burst);
          const frame = await this.waitForStatus((status) => status.confirmedBytes > confirmed, 6000);
          if (!frame) {
            throw new DfuFailure(
              "errStalled",
              { sent: confirmed - baseConfirmed, total: totalBytes },
            );
          }
          if (frame.state === ProxyState.Error) {
            throw new DfuFailure("errTarget", { reason: errorText(frame.lastError) });
          }
          confirmed = Math.max(confirmed, frame.confirmedBytes);
          this.progress("streaming", confirmed, sentBytes);
        }
      } finally {
        await this.ble.setWriteQueueEnabled(true); // local transport setting, safe after retire
      }

      // 6. FINISH_DFU: CRC16 postvalidation and bank activation on target.
      // Last point where cancel applies. No await between the check and the flag, so a cancel
      // either stops the session here or arrives after FINISH and is ignored.
      this.throwIfCancelled();
      this.finishSent = true;
      this.progress("finishing", confirmed, sentBytes);
      await this.link.writeCharacteristic(GDFU_CHAR_UUIDS.command, encodeCommand(
        Command.FinishDfu,
        this.options.forceBootloader ? new Uint8Array([FINISH_FORCE_BOOTLOADER]).buffer : undefined,
      ));
      const finished = await this.waitForStatus(
        (frame) => frame.state === ProxyState.Idle && frame.lastError === 0,
        15000,
      );
      if (!finished || finished.state !== ProxyState.Idle) {
        throw finished ? new DfuFailure("errPostvalidation", { reason: errorText(finished.lastError) }) : new DfuFailure("errFinishNoAck");
      }
      // First confirmation done: the image passed the target's checks in flash.
      this.validated = true;
      this.progress("verifying", confirmed, sentBytes);

      // 7. Boot verify (second confirmation). The proxy's IDLE only proves the target ACKed FINISH
      // (CRC validated + image activated); the target then spends up to
      // the bootloader's GDFU_FINISH_ACK_WINDOW_MS (12 s) re-ACKing lost
      // retries before it resets. The beacon ID is MAC-derived, so it
      // survives that reboot: an image that
      // fails to start drops the target back into the bootloader and the same
      // ID reappears in DISCOVERY. The pre-session entry has long drained by
      // now (START's ~9 s erase wait + streaming exceed the proxy's 15 s
      // discovery TTL), so any live entry is a fresh post-reboot beacon.
      const verifyDeadline =
        Date.now() +
        (this.options.bootVerifyTimeoutMs ??
          (bootloaderUpdate ? BOOTLOADER_VERIFY_TIMEOUT_MS : BOOT_VERIFY_TIMEOUT_MS));
      let bootloaderBack = false;
      while (Date.now() < verifyDeadline && !bootloaderBack) {
        this.throwIfCancelled();
        try {
          const entries = parseDiscovery(
            await this.link.readCharacteristic(GDFU_CHAR_UUIDS.discovery),
          );
          const beacon = entries.find(
            (entry) => entry.targetId === target.targetId && entry.ttlSeconds > 0,
          );
          // A GDFU bootloader must come back beaconing, and with the board it was
          // built for (the beacon carries the running bootloader's board ID).
          // Firmware and non-GDFU bootloaders must not beacon: a beacon means
          // the old bootloader is still running.
          if (beacon && expectBeacon) {
            const expectedBoard = this.options.expectedBoard ?? 0;
            if (expectedBoard !== 0 && beacon.board !== 0 && beacon.board !== expectedBoard) {
              throw new DfuFailure("errBootloaderBoardMismatch", {
                expected: BOARD_NAMES[expectedBoard] ?? String(expectedBoard),
                actual: BOARD_NAMES[beacon.board] ?? String(beacon.board),
              });
            }
            bootloaderBack = true;
            continue;
          }
          if (beacon) {
            throw new DfuFailure(
              "errBootFallback",
            );
          }
        } catch (error) {
          if (error instanceof DfuFailure || error instanceof DfuRetiredError) {
            throw error;
          }
          // Transient GATT churn: keep polling; a dropped link must not fail a
          // transfer the target has already validated.
        }
        await sleep(Math.min(DISCOVERY_POLL_MS, Math.max(0, verifyDeadline - Date.now())));
      }
      if (expectBeacon && !bootloaderBack) {
        if (this.options.forceBootloader) {
          // Forced onto another board/band: the new bootloader may beacon where this
          // proxy cannot hear it. Accepted by the target, but not confirmed.
          this.progress("unverified", confirmed, sentBytes);
          return;
        }
        throw new DfuFailure("errBootloaderNotBack");
      }
      this.progress("success", confirmed, sentBytes);
    } catch (error) {
      // Best-effort abort. A failed transfer must not leave proxy or target
      // state active while the phone remains connected. A retired session skips it:
      // the link may now carry another transfer.
      if (!this.retired) {
        try {
          await this.link.writeCharacteristic(GDFU_CHAR_UUIDS.command, encodeCommand(Command.Abort));
          await this.waitForStatus((frame) => frame.state === ProxyState.Idle, 5000);
        } catch {
          // Proxy may be unreachable; disconnect recovery handles it.
        }
      }
      if (this.retired) {
        return;
      }
      if (error instanceof DfuCancelledError) {
        this.progress("cancelled", 0, 0);
        return;
      }
      this.progress("failed", 0, 0, error);
      throw error;
    } finally {
      await this.releaseStatus();
      this.statusFrames = [];
      this.statusChanged = null;
    }
  }
}
