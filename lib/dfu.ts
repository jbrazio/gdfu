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
import { NONCE_SIZE, START_FORCE_BOOTLOADER, deriveKeys, fingerprint, plainProgress, sealImage, sealStart } from "./auth";
import {
  BOARD_NAMES,
  CAP_AUTH,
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
/** GDFU_PROXY_DISCOVERY_TTL_MS on every proxy: an entry starts at this TTL when a beacon arrives. */
const DISCOVERY_TTL_MS = 15000;
/** Two 5 s beacon intervals: a target sends no beacons during a session, so its entry can expire. */
const BEACON_WAIT_MS = 10000;
/** A protected target closes a dropped session after 30 s and beacons a new challenge within 5 s. */
const CHALLENGE_WAIT_MS = 45000;
/** NACK 16 with the correct key: the challenge changed, so wait for the next beacon. */
const NEXT_BEACON_MS = 6000;
/**
 * Longest time from START_DFU to Streaming or an error status. The ESP32 proxy (gdfu-proxy
 * src/main.cpp, src/gdfu_config.h) and the Companion Bootloader (gdfu-bootloader
 * src/proxy/gdfu_proxy.c) use the same values:
 *   START: GDFU_START_MAX_TX (60) tries with a 1 s ACK window, then 15 s after the last one = about 75 s.
 *     ESP32 proxies up to 2026.12.4-rc4 and Companion Bootloaders up to 2026.12.4-rc5 send 5 tries with
 *     a 15 s window, 200 ms between tries = 75.8 s. The value below covers both.
 *   SET_TX_POWER: 5 tries of 10 s, but the proxy ends its session 30 s after the START ACK
 *     (GDFU_PROXY_SESSION_TIMEOUT_MS) and reports error 4 = 30 s
 *   margin for the time on air, the proxy loop and the BLE notification = 5 s
 * ESP32 proxies before 2026.12.4-rc4 stop earlier: they report error 4 after 30 s without a START ACK.
 * Change this value together with the proxy retries.
 */
export const START_TIMEOUT_MS = 5 * 15000 + 4 * 200 + 30000 + 5000; // 110.8 s
/**
 * Longest wait for DATA progress and for the FINISH ACK. Every proxy closes its session and reports
 * error 4 when it hears no ACK for 30 s (GDFU_PROXY_SESSION_TIMEOUT_MS), and so does the target
 * (GDFU_SESSION_TIMEOUT_MS). 30 s + 2 s margin, so that error 4 arrives first.
 * Until then error 13 is not final:
 *   DATA: the proxy reports it after each round of tries (5 x 2 s up to 2026.12.3, 40 x 100 ms from
 *     2026.12.4), keeps the chunks and starts the next round by itself.
 *   FINISH: the proxy stops after one round (5 x 2 s) but keeps the session, so the app sends FINISH again.
 */
export const PROXY_SESSION_WAIT_MS = 30000 + 2000;
/**
 * Time between two FINISH commands: one round of the proxy (5 x 2 s) + 0.5 s. STATUS keeps the old error 13
 * during a round, and a FINISH that arrives before the end of the round is refused.
 */
const FINISH_RESEND_MS = 5 * 2000 + 500;
/** Silence after which the screen says that the proxy still tries. A normal answer takes less than 1 s. */
const RETRY_NOTICE_MS = 3000;
/** Proxy error codes: session expired, and no answer over radio. */
const ERROR_SESSION = 4;
const ERROR_RADIO = 13;
/** A target closes a silent session after this time. From then on it treats a repeated START as a new one. */
const TARGET_SESSION_MS = 30000;
/** NACK codes that an authenticated START can recover from. */
const NACK_BUSY = 14;
const NACK_AUTH = 16;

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
  /** Authenticated update: waiting for a new challenge before START. */
  | "waiting"
  | "starting"
  | "init"
  | "streaming"
  | "finishing"
  /** FINISH acknowledged (image validated in flash); waiting for the reboot check. */
  | "verifying"
  | "success"
  /** Complete as far as the app knows, but not confirmed: no FINISH ACK (validated is false), or no reboot check for a forced update. */
  | "unverified"
  | "failed"
  | "cancelled";

/** Progress snapshot surfaced to the UI on every poll tick. */
export interface DfuProgress {
  phase: DfuPhase;
  bleDeliveredBytes: number;
  confirmedBytes: number;
  /** Confirmed bytes of the plain image, without init packet, tags and padding; compare with totalBytes. */
  imageBytes: number;
  totalBytes: number;
  /** First confirmation: the target ACKed FINISH, so CRC16 (and marker, unless forced) passed in flash. */
  validated: boolean;
  /** No answer from the target for some seconds; the proxy still tries. */
  retrying: boolean;
  /** START was sent, now or by an earlier session (alreadyErased), so the firmware may be erased. */
  startSent: boolean;
  /** Challenge of the last authenticated START that the target did not refuse; pass it to a retry. */
  usedChallenge: Uint8Array | null;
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

/** Protocol error code as a translatable message (dfuErr0–16). */
export function errorText(code: number): Message {
  return code >= 0 && code <= 16
    ? { key: `dfuErr${code}` as MessageKey }
    : { key: "errUnknown", params: { code } };
}

/**
 * Bootloaders before code 14 NACK every rejected START with code 2, mostly
 * because a failed run's session is still open (30 s idle timeout). The app
 * already blocks real profile mismatches before START, so say that instead.
 * Bootloaders before 2026.11.3 accept only applications and NACK a SoftDevice package with code 8.
 */
export function startErrorText(code: number, hasSoftDevice = false): Message {
  if (code === 8 && hasSoftDevice) {
    return { key: "dfuErr8SoftDevice" };
  }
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
  /** Stored device key of the target. With a key, the session never sends a plain update. */
  key?: Uint8Array | null;
  /** usedChallenge of an earlier session with this target: wait until the target has a different one. */
  usedChallenge?: Uint8Array | null;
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

const hexId = (targetId: number): string => `0x${targetId.toString(16).padStart(8, "0")}`;
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);
const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();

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
    this.usedChallenge = options.usedChallenge ?? null;
  }

  private usedChallenge: Uint8Array | null;

  /** Sealed DATA payloads of an authenticated session; wiped when the session ends. */
  private sealed: Uint8Array[] = [];

  /** Set just before START is written; the target erases its firmware before it sends the ACK. */
  private startSent: boolean;

  /** Set once the target ACKs FINISH; every later snapshot (success or failure) carries it. */
  private validated = false;

  /** Set while the proxy repeats DATA or FINISH without an answer. */
  private retrying = false;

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
    const initSize = this.options.initData.length;
    const imageBytes = this.options.key ? plainProgress(confirmedBytes, initSize) : Math.max(0, confirmedBytes - initSize);
    this.options.onProgress({
      phase,
      bleDeliveredBytes,
      confirmedBytes,
      imageBytes: Math.min(imageBytes, this.options.appData.length),
      totalBytes: this.options.appData.length,
      validated: this.validated,
      retrying: this.retrying,
      startSent: this.startSent,
      usedChallenge: this.usedChallenge,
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

  /**
   * waitForStatus for DATA and FINISH, for PROXY_SESSION_WAIT_MS. It continues after error 13 while the
   * proxy has the session; a closed session has no accepted bytes. `onSilence` runs one time.
   */
  private async waitWhileProxyTries(
    predicate: (frame: ProxyStatusFrame) => boolean,
    onSilence: () => void,
    onRadioError: () => Promise<void> = async () => undefined,
  ): Promise<ProxyStatusFrame | null> {
    const deadline = Date.now() + PROXY_SESSION_WAIT_MS;
    const noticeAt = Date.now() + RETRY_NOTICE_MS;
    try {
      for (;;) {
        const frame = await this.waitForStatus(predicate, (this.retrying ? deadline : noticeAt) - Date.now());
        const radioError = frame?.state === ProxyState.Error && frame.lastError === ERROR_RADIO && frame.acceptedBytes > 0;
        if (frame && !radioError) {
          return frame;
        }
        if (Date.now() >= deadline) {
          return null;
        }
        if (!this.retrying) {
          this.retrying = true;
          onSilence();
        }
        if (radioError) {
          await onRadioError();
        }
      }
    } finally {
      this.retrying = false;
    }
  }

  /** Waits, but stops at once when the session is cancelled or retired. */
  private async pause(ms: number): Promise<void> {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      this.throwIfCancelled();
      await sleep(Math.min(250, end - Date.now()));
    }
    this.throwIfCancelled();
  }

  /**
   * Waits for a live beacon, then selects the target. `deadline` can extend the wait for the beacon.
   * Refuses a target whose capabilities do not agree with the stored key.
   */
  private async selectTarget(deadline: number): Promise<void> {
    const { target, key } = this.options;
    const id = hexId(target.targetId);
    const beaconDeadline = Math.max(deadline, Date.now() + (this.options.beaconWaitMs ?? BEACON_WAIT_MS));
    let entry: DiscoveredTarget | undefined;
    for (;;) {
      entry = parseDiscovery(await this.link.readCharacteristic(GDFU_CHAR_UUIDS.discovery)).find(
        (beacon) => beacon.targetId === target.targetId && beacon.ttlSeconds > 0,
      );
      if (entry) {
        break;
      }
      this.throwIfCancelled();
      const remainingMs = beaconDeadline - Date.now();
      if (remainingMs <= 0) {
        throw new DfuFailure("errTargetGone", { id });
      }
      await sleep(Math.min(DISCOVERY_POLL_MS, remainingMs));
      this.throwIfCancelled();
    }
    // Both ways round: no plain firmware for a target with a stored key, and no START that can only fail.
    const isProtected = ((entry.caps ?? 0) & CAP_AUTH) !== 0;
    if (isProtected !== Boolean(key)) {
      throw new DfuFailure(key ? "errNodeNoKey" : "errKeyMissing", { id });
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
      throw new DfuFailure("errTargetNotSelectable", { id });
    }
  }

  /** Writes START and returns the proxy's answer: Streaming, an error frame, or null after a timeout. */
  private async start(payload: ArrayBuffer): Promise<ProxyStatusFrame | null> {
    const erasedBefore = this.startSent;
    this.startSent = true;
    this.progress("starting", 0, 0);
    const sentAt = Date.now();
    await this.link.writeCharacteristic(GDFU_CHAR_UUIDS.command, encodeCommand(Command.StartDfu, payload));
    const frame = await this.waitForStatus((status) => status.state === ProxyState.Streaming, START_TIMEOUT_MS);
    // The target checks the tag first, so NACK 16 means that this START erased nothing. A late one proves
    // nothing: the target can accept a try, lose the ACK, close the session and refuse the next try.
    if (frame?.state === ProxyState.Error && frame.lastError === NACK_AUTH && Date.now() - sentAt < TARGET_SESSION_MS) {
      this.startSent = erasedBefore;
    }
    return frame;
  }

  private startFailure(frame: ProxyStatusFrame | null): DfuFailure {
    return frame
      ? new DfuFailure("errStartFailed", { reason: startErrorText(frame.lastError, (this.options.sdSize ?? 0) > 0) })
      : new DfuFailure("errStartTimeout");
  }

  /**
   * Seals the image for the current challenge and sends START; returns the sealed DATA payloads. An
   * earlier session can still be open on the target. Then the challenge is the used one, or START gets
   * NACK 14, and the session waits for a new challenge, for 45 s at most.
   */
  private async startAuthenticated(key: Uint8Array, startPacket: Uint8Array): Promise<Uint8Array[]> {
    const { target, initData, appData, forceBootloader } = this.options;
    if (!(await this.link.hasCharacteristic(GDFU_CHAR_UUIDS.targetAuth))) {
      throw new DfuFailure("errProxyNoAuth", { id: hexId(target.targetId) });
    }
    let oldChallenge = this.usedChallenge;
    let deadline = oldChallenge ? Date.now() + CHALLENGE_WAIT_MS : 0;
    let refused = false;
    for (;;) {
      const challenge = await this.readChallenge(key, oldChallenge, deadline);
      // A new nonce for every START: the same key stream must never encrypt two images.
      const nonce = crypto.getRandomValues(new Uint8Array(NONCE_SIZE));
      const keys = deriveKeys(key, challenge, nonce, target.targetId);
      this.wipe();
      this.sealed = sealImage(initData, appData, keys);
      const payload = sealStart(startPacket, forceBootloader ? START_FORCE_BOOTLOADER : 0, nonce, keys);
      keys.enc.fill(0);
      keys.mac.fill(0);

      const usedBefore = this.usedChallenge;
      this.usedChallenge = challenge;
      const frame = await this.start(toArrayBuffer(payload));
      if (frame?.state === ProxyState.Streaming) {
        return this.sealed;
      }
      if (frame?.lastError === NACK_AUTH) {
        this.usedChallenge = usedBefore;
        if (!refused) {
          refused = true;
          this.progress("waiting", 0, 0);
          await this.pause(NEXT_BEACON_MS);
          continue;
        }
      } else if (frame?.lastError === NACK_BUSY) {
        deadline ||= Date.now() + CHALLENGE_WAIT_MS;
        if (Date.now() < deadline) {
          oldChallenge = challenge;
          continue;
        }
      }
      throw this.startFailure(frame);
    }
  }

  /**
   * Selects the target and reads its challenge. Until `deadline` it repeats this while the challenge is
   * `oldChallenge`: the proxy drops a silent target, so each read needs a new selection.
   */
  private async readChallenge(key: Uint8Array, oldChallenge: Uint8Array | null, deadline: number): Promise<Uint8Array> {
    const { targetId } = this.options.target;
    const id = hexId(targetId);
    for (;;) {
      if (Date.now() < deadline) {
        this.progress("waiting", 0, 0);
      }
      let auth: TargetAuth | null = null;
      try {
        await this.selectTarget(deadline);
        auth = parseTargetAuth(await this.link.readCharacteristic(GDFU_CHAR_UUIDS.targetAuth));
      } catch (error) {
        // The entry can expire between the beacon check and SELECT.
        if (!(error instanceof DfuFailure && error.key === "errTargetNotSelectable" && Date.now() < deadline)) {
          throw error;
        }
      }
      if (auth?.targetId === targetId) {
        if ((auth.caps & CAP_AUTH) === 0) {
          throw new DfuFailure("errNodeNoKey", { id });
        }
        // No valid key slot on the node: it refuses every update until a key is set again.
        if (auth.fingerprint.every((byte) => byte === 0)) {
          throw new DfuFailure("errNodeKeyDamaged", { id });
        }
        const expected = fingerprint(key);
        if (!sameBytes(auth.fingerprint, expected)) {
          throw new DfuFailure("errWrongKey", { id, actual: hex(auth.fingerprint), expected: hex(expected) });
        }
        if (!oldChallenge || !sameBytes(auth.challenge, oldChallenge) || Date.now() >= deadline) {
          return auth.challenge;
        }
      } else if (Date.now() >= deadline) {
        throw new DfuFailure("errTargetAuth", { id });
      }
      await this.pause(Math.min(DISCOVERY_POLL_MS, deadline - Date.now()));
    }
  }

  private wipe(): void {
    this.sealed.forEach((chunk) => chunk.fill(0));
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
      // 3. START_DFU with Nordic start packet; target erases flash.
      const startPacket = encodeStartPayload(totalBytes, sdSize, blSize);
      let chunks: Uint8Array[];
      if (this.options.key) {
        chunks = await this.startAuthenticated(this.options.key, new Uint8Array(startPacket));
      } else {
        await this.selectTarget(0);
        const started = await this.start(startPacket);
        if (started?.state !== ProxyState.Streaming) {
          throw this.startFailure(started);
        }
        chunks = [initData];
        for (let at = 0; at < totalBytes; at += CHUNK_SIZE) {
          chunks.push(alignChunk(appData.subarray(at, at + CHUNK_SIZE)));
        }
      }

      // The target sends no beacons during a session, so every earlier beacon is older than this.
      const startedAt = Date.now();

      // 4. INIT packet: first DATA write, with response, wait for confirm.
      this.progress("init", 0, 0);
      await this.link.writeCharacteristic(GDFU_CHAR_UUIDS.dataStream, toArrayBuffer(chunks[0]));
      const initAck = await this.waitWhileProxyTries(
        (frame) => frame.confirmedBytes >= chunks[0].length,
        () => this.progress("init", 0, 0),
      );
      if (!initAck || initAck.state === ProxyState.Error) {
        throw initAck ? new DfuFailure("errInitRejected", { reason: errorText(initAck.lastError) }) : new DfuFailure("errInitNoAck");
      }
      const baseConfirmed = chunks[0].length;

      // 5. Stream chunks with the 8-chunk proxy flow window. All counts are bytes on the wire: with a
      // key they include the tags.
      const streamBytes = this.options.key ? chunks.reduce((sum, chunk) => sum + chunk.length, -baseConfirmed) : totalBytes;
      let nextChunk = 1;
      let sentBytes = 0;
      let confirmed = baseConfirmed;
      await this.link.setWriteQueueEnabled(false);
      try {
        this.progress("streaming", baseConfirmed, 0);
        while (confirmed - baseConfirmed < streamBytes) {
          this.throwIfCancelled();
          const burst: Promise<void>[] = [];
          while (
            nextChunk < chunks.length &&
            sentBytes - (confirmed - baseConfirmed) < MAX_QUEUE_CHUNKS * CHUNK_SIZE
          ) {
            const chunk = chunks[nextChunk++];
            burst.push(this.link.writeCharacteristic(GDFU_CHAR_UUIDS.dataStream, toArrayBuffer(chunk), true));
            sentBytes += chunk.length;
          }
          await Promise.all(burst);
          const frame = await this.waitWhileProxyTries(
            (status) => status.confirmedBytes > confirmed,
            () => this.progress("streaming", confirmed, sentBytes),
          );
          if (!frame) {
            throw new DfuFailure(
              "errStalled",
              { sent: confirmed - baseConfirmed, total: streamBytes },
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
      let finishAt = 0;
      const sendFinish = async (): Promise<void> => {
        if (Date.now() - finishAt < FINISH_RESEND_MS) {
          return;
        }
        finishAt = Date.now();
        await this.link.writeCharacteristic(GDFU_CHAR_UUIDS.command, encodeCommand(
          Command.FinishDfu,
          this.options.forceBootloader ? new Uint8Array([FINISH_FORCE_BOOTLOADER]).buffer : undefined,
        ));
      };
      await sendFinish();
      // The proxy repeats FINISH with the same sequence, so a target that accepted it only sends its ACK again.
      const finished = await this.waitWhileProxyTries(
        (frame) => frame.state === ProxyState.Idle && frame.lastError === 0,
        () => this.progress("finishing", confirmed, sentBytes),
        sendFinish,
      );
      if (finished?.state === ProxyState.Error && finished.lastError !== ERROR_SESSION && finished.lastError !== ERROR_RADIO) {
        throw new DfuFailure("errPostvalidation", { reason: errorText(finished.lastError) }); // the target refused the image
      }
      // First confirmation: the image passed the target's checks in flash. Without an ACK the target can
      // have accepted FINISH, sent ACKs for 12 s and restarted, or it never heard FINISH. Then the boot
      // check can prove a failure, but silence is no proof of success.
      this.validated = finished?.state === ProxyState.Idle;
      this.progress("verifying", confirmed, sentBytes);

      // 7. Boot verify (second confirmation). The proxy's IDLE only proves the target ACKed FINISH
      // (CRC validated + image activated); the target then spends up to
      // the bootloader's GDFU_FINISH_ACK_WINDOW_MS (12 s) re-ACKing lost
      // retries before it resets. The beacon ID is MAC-derived, so it
      // survives that reboot: an image that
      // fails to start drops the target back into the bootloader and the same
      // ID reappears in DISCOVERY. After a short update the proxy can still
      // hold the pre-session entry (15 s TTL), so only an entry whose beacon
      // arrived after START is a post-reboot beacon.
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
            (entry) =>
              entry.targetId === target.targetId &&
              entry.ttlSeconds > 0 &&
              Date.now() - (DISCOVERY_TTL_MS - entry.ttlSeconds * 1000) >= startedAt,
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
      if (!this.validated) {
        // No beacon, or a beacon that the old bootloader can also send.
        this.progress("unverified", confirmed, sentBytes);
        return;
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
      this.wipe();
      await this.releaseStatus();
      this.statusFrames = [];
      this.statusChanged = null;
    }
  }
}
