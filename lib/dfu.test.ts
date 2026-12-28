import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import {
  Command,
  DfuSession,
  START_TIMEOUT_MS,
  encodeCommand,
  encodeStartPayload,
  errorText,
  resultMessages,
  startErrorText,
  type DfuProgress,
} from "./dfu";
import { translate } from "./i18n";
import { GDFU_CHAR_UUIDS, ProxyState, type GdfuBle, type ProxyStatusFrame } from "./bluetooth";

const target = { targetId: 1, profile: 1, rssi: -60, ttlSeconds: 5, board: 0 };
const initData = new Uint8Array([1, 2, 3, 4]);
const appData = new Uint8Array(192);

class FakeBle {
  readonly writes: { uuid: string; withoutResponse: boolean; bytes: number[] }[] = [];
  private statusListener: ((frame: ProxyStatusFrame) => void) | null = null;
  statusReads = 0;
  queueEnabled = true;

  constructor(private readonly appBytes = 192) {}

  async setWriteQueueEnabled(enabled: boolean): Promise<void> {
    this.queueEnabled = enabled;
  }

  async writeCharacteristic(
    uuid: string,
    value: ArrayBuffer,
    withoutResponse = false,
  ): Promise<void> {
    this.writes.push({ uuid, withoutResponse, bytes: [...new Uint8Array(value)] });
    const command = new Uint8Array(value)[0];
    if (uuid === GDFU_CHAR_UUIDS.command) {
      const state = command === 2 ? ProxyState.Streaming : ProxyState.Idle;
      const confirmed = command === 5 ? this.appBytes + 4 : 0;
      queueMicrotask(() =>
        this.emit({
          state,
          acceptedBytes: confirmed,
          confirmedBytes: confirmed,
          lastError: 0,
          ackRssi: null,
        }),
      );
      return;
    }
    if (uuid === GDFU_CHAR_UUIDS.dataStream && !withoutResponse) {
      queueMicrotask(() =>
        this.emit({
          state: ProxyState.Streaming,
          acceptedBytes: 4,
          confirmedBytes: 4,
          lastError: 0,
          ackRssi: null,
        }),
      );
      return;
    }
    if (uuid === GDFU_CHAR_UUIDS.dataStream && withoutResponse) {
      const dataWrites = this.writes.filter((w) => w.uuid === GDFU_CHAR_UUIDS.dataStream).length;
      const confirmed = Math.min(4 + dataWrites * 192, 4 + this.appBytes);
      queueMicrotask(() =>
        this.emit({
          state: ProxyState.Streaming,
          acceptedBytes: confirmed,
          confirmedBytes: confirmed,
          lastError: 0,
          ackRssi: null,
        }),
      );
    }
  }

  async readCharacteristic(uuid: string): Promise<DataView> {
    if (uuid === GDFU_CHAR_UUIDS.discovery) {
      return new DataView(new Uint8Array([1, 0, 0, 0, 1, 1, 196, 0, 5]).buffer);
    }
    throw new Error(`unexpected read ${uuid}`);
  }

  async readStatus(): Promise<ProxyStatusFrame> {
    this.statusReads += 1;
    return {
      state: ProxyState.Idle,
      acceptedBytes: 0,
      confirmedBytes: 0,
      lastError: 0,
      ackRssi: null,
    };
  }

  async subscribeStatus(onFrame: (frame: ProxyStatusFrame) => void): Promise<() => void> {
    this.statusListener = onFrame;
    return () => {
      this.statusListener = null;
    };
  }

  protected emit(frame: ProxyStatusFrame): void {
    this.statusListener?.(frame);
  }
}

/** Live discovery entry for target id 1, as read before the session starts. */
const liveDiscovery = () => new DataView(new Uint8Array([1, 0, 0, 0, 1, 1, 196, 0, 5]).buffer);
/** The same entry just after a new beacon: the proxy starts it at its full 15 s TTL. */
const freshDiscovery = () => new DataView(new Uint8Array([1, 0, 0, 0, 1, 1, 196, 0, 15]).buffer);
const emptyDiscovery = () => new DataView(new Uint8Array([0]).buffer);

/** Live for the pre-SELECT check, then `after` for every boot-verify poll. */
function discoveryAfterSelection(after: () => DataView): (ble: FakeBle) => void {
  return (ble) => {
    let reads = 0;
    ble.readCharacteristic = async (uuid) => {
      if (uuid !== GDFU_CHAR_UUIDS.discovery) {
        throw new Error(`unexpected read ${uuid}`);
      }
      return reads++ === 0 ? liveDiscovery() : after();
    };
  };
}

test("DfuSession advances transfer from STATUS notifications without polling", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const progress: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    bootVerifyTimeoutMs: 150,
    onProgress: (value) => progress.push(value),
  });

  await session.run();

  assert.equal(ble.statusReads, 0);
  assert.equal(progress.at(-1)?.phase, "success");
  assert.deepEqual(
    ble.writes
      .filter((write) => write.uuid === GDFU_CHAR_UUIDS.dataStream)
      .map((write) => write.withoutResponse),
    [false, true],
  );
});

test("DfuSession disables the BLE write queue while streaming and restores it after", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const streamingQueueStates: boolean[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    bootVerifyTimeoutMs: 150,
    onProgress: (value) => {
      if (value.phase === "streaming") {
        streamingQueueStates.push(ble.queueEnabled);
      }
    },
  });

  await session.run();

  assert.ok(streamingQueueStates.length > 0);
  assert.ok(streamingQueueStates.every((enabled) => !enabled));
  assert.equal(ble.queueEnabled, true);
});

test("DfuSession reports success only after the target's reboot window", async () => {
  const ble = new FakeBle();
  // Target stopped beaconing when the session started; entry drained by FINISH.
  discoveryAfterSelection(emptyDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    bootVerifyTimeoutMs: 150,
    onProgress: (value) => phases.push(value),
  });

  const startedAt = Date.now();
  await session.run();

  // Success is held back through the whole reboot-verify window.
  assert.ok(Date.now() - startedAt >= 150);
  assert.equal(phases.at(-1)?.phase, "success");
  assert.ok(phases.filter((value) => value.phase === "finishing").length >= 1);
});

test("DfuSession fails when the target falls back into its bootloader", async () => {
  const ble = new FakeBle();
  // Same target ID beaconing again after the reboot: the image did not start.
  discoveryAfterSelection(freshDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    bootVerifyTimeoutMs: 150,
    onProgress: (value) => phases.push(value),
  });

  await assert.rejects(session.run(), /fell back into its bootloader/);
  assert.equal(phases.at(-1)?.phase, "failed");
});

for (const expectBeacon of [false, true]) {
  test(`the boot check ignores the pre-session discovery entry (expectBeacon ${expectBeacon})`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    const beaconAt = Date.now() - 3000;
    const ble = new FakeBle();
    let staleReads = 0;
    // The proxy keeps the last beacon before the session for 15 s; the target sends no other beacon.
    ble.readCharacteristic = async () => {
      const ttl = Math.floor((15000 - (Date.now() - beaconAt)) / 1000);
      if (ttl < 0) {
        return emptyDiscovery();
      }
      staleReads += 1;
      return new DataView(new Uint8Array([1, 0, 0, 0, 1, 1, 196, 0, ttl]).buffer);
    };
    const phases: DfuProgress[] = [];
    let done = false;
    let error: { key?: string } | undefined;
    void new DfuSession(ble as unknown as GdfuBle, {
      target, initData, appData, expectBeacon, ...(expectBeacon && { sdSize: 128, blSize: 64 }),
      onProgress: (value) => phases.push(value),
    }).run().catch((cause) => (error = cause)).finally(() => (done = true));
    while (!done) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(50);
    }
    assert.ok(staleReads > 1, "the boot check saw the old entry");
    assert.equal(error?.key, expectBeacon ? "errBootloaderNotBack" : undefined);
    assert.equal(phases.at(-1)?.phase, expectBeacon ? "failed" : "success");
  });
}

test("DfuSession treats a returning beacon as success after a bootloader update", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(freshDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    sdSize: 128,
    blSize: 64,
    expectBeacon: true,
    bootVerifyTimeoutMs: 150,
    onProgress: (value) => phases.push(value),
  });

  await session.run();
  assert.equal(phases.at(-1)?.phase, "success");
});

test("DfuSession fails a bootloader update whose target never beacons again", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    sdSize: 128,
    blSize: 64,
    expectBeacon: true,
    bootVerifyTimeoutMs: 150,
    onProgress: () => undefined,
  });

  await assert.rejects(session.run(), /bootloader update not confirmed/);
});

/** Fresh entry for target 1 whose proxy appends the beacon board byte (newer proxies). */
const freshDiscoveryWithBoard = (board: number) => () => new DataView(new Uint8Array([1, 0, 0, 0, 1, 1, 196, 0, 15, board]).buffer);

/** The proxy reports the target's FINISH NACK: image failed validation in flash. */
class FinishNackBle extends FakeBle {
  async writeCharacteristic(uuid: string, value: ArrayBuffer, withoutResponse = false): Promise<void> {
    if (uuid === GDFU_CHAR_UUIDS.command && new Uint8Array(value)[0] === 5) {
      this.writes.push({ uuid, withoutResponse, bytes: [...new Uint8Array(value)] });
      const listener = (this as unknown as { statusListener: ((frame: ProxyStatusFrame) => void) | null }).statusListener;
      queueMicrotask(() => listener?.({ state: ProxyState.Error, acceptedBytes: 196, confirmedBytes: 196, lastError: 15, ackRssi: null }));
      return;
    }
    return super.writeCharacteristic(uuid, value, withoutResponse);
  }
}

test("bootloader update passes both checks: validated in flash, then back with the expected board", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(freshDiscoveryWithBoard(1))(ble);
  const phases: DfuProgress[] = [];
  await new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, sdSize: 128, blSize: 64, expectBeacon: true, expectedBoard: 1,
    bootVerifyTimeoutMs: 150, onProgress: (value) => phases.push(value),
  }).run();
  const order = phases.map((value) => value.phase);
  assert.ok(order.indexOf("finishing") < order.indexOf("verifying"), "verifying follows finishing");
  assert.ok(order.indexOf("verifying") < order.indexOf("success"));
  assert.ok(phases.filter((value) => value.phase === "finishing").every((value) => value.validated === false));
  assert.ok(phases.slice(order.indexOf("verifying")).every((value) => value.validated === true));
});

test("bootloader update fails the reboot check when another board's bootloader answers", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(freshDiscoveryWithBoard(3))(ble);
  const phases: DfuProgress[] = [];
  const run = new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, sdSize: 128, blSize: 64, expectBeacon: true, expectedBoard: 1,
    bootVerifyTimeoutMs: 150, onProgress: (value) => phases.push(value),
  }).run();
  await assert.rejects(run, (error: unknown) => {
    const failure = error as { key?: string; params?: Record<string, unknown> };
    return failure.key === "errBootloaderBoardMismatch"
      && failure.params?.expected === "Heltec T114" && failure.params?.actual === "SenseCAP Solar P1";
  });
  assert.equal(phases.at(-1)?.phase, "failed");
  assert.equal(phases.at(-1)?.validated, true);
});

test("forced bootloader update without a beacon ends unverified, not failed", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const phases: DfuProgress[] = [];
  await new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, sdSize: 128, blSize: 64, expectBeacon: true, expectedBoard: 3, forceBootloader: true,
    bootVerifyTimeoutMs: 50, onProgress: (value) => phases.push(value),
  }).run();
  assert.equal(phases.at(-1)?.phase, "unverified");
  assert.equal(phases.at(-1)?.validated, true);
});

test("a FINISH NACK fails the flash validation check before any reboot check", async () => {
  const ble = new FinishNackBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const run = new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, sdSize: 128, blSize: 64, expectBeacon: true,
    bootVerifyTimeoutMs: 50, onProgress: (value) => phases.push(value),
  }).run();
  await assert.rejects(run, (error: unknown) => (error as { key?: string }).key === "errPostvalidation");
  assert.equal(phases.at(-1)?.phase, "failed");
  assert.equal(phases.at(-1)?.validated, false);
  assert.ok(!phases.some((value) => value.phase === "verifying"));
});

test("cancel after FINISH is acknowledged does not abort the reboot check", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, bootVerifyTimeoutMs: 100,
    onProgress: (value) => {
      phases.push(value);
      if (value.phase === "verifying") {
        session.cancel(); // the image is already validated in flash: nothing left to cancel
      }
    },
  });
  await session.run();
  assert.equal(phases.at(-1)?.phase, "success");
  const commands = ble.writes.filter((write) => write.uuid === GDFU_CHAR_UUIDS.command).map((write) => write.bytes[0]);
  assert.equal(commands.lastIndexOf(3) < commands.indexOf(5), true, "no ABORT after FINISH (the first ABORT is the pre-session reset)");
});

const commandsOf = (ble: FakeBle, from = 0) =>
  ble.writes.slice(from).filter((write) => write.uuid === GDFU_CHAR_UUIDS.command).map((write) => write.bytes[0]);

test("a session retired during verification never sends ABORT, even past its deadline", async () => {
  const ble = new FakeBle();
  let discoveryReads = 0;
  ble.readCharacteristic = async () => (discoveryReads++ === 0 ? liveDiscovery() : emptyDiscovery());
  const phases: DfuProgress[] = [];
  let writesAtRetire = -1;
  const session = new DfuSession(ble as unknown as GdfuBle, {
    // A bootloader that never beacons again would fail with errBootloaderNotBack and ABORT.
    target, initData, appData, sdSize: 128, blSize: 64, expectBeacon: true, bootVerifyTimeoutMs: 100,
    onProgress: (value) => {
      phases.push(value);
      if (value.phase === "verifying") {
        writesAtRetire = ble.writes.length;
        session.retire(); // disconnect while verifying
      }
    },
  });
  await session.run(); // resolves quietly instead of rejecting with errBootloaderNotBack
  const readsAtEnd = discoveryReads;
  await new Promise((resolve) => setTimeout(resolve, 250)); // well past the old verify deadline
  assert.equal(phases.at(-1)?.phase, "verifying", "no progress after retire");
  assert.deepEqual(commandsOf(ble, writesAtRetire), [], "no command after retire");
  assert.equal(discoveryReads, readsAtEnd, "no discovery polling after retire");
});

test("a retired session cannot abort a new transfer on the reused BLE object", async () => {
  // Capacitor keeps one GdfuBle across disconnect/reconnect; the target keeps beaconing, so the
  // old application session would see errBootFallback and ABORT on its first verify poll.
  const ble = new FakeBle();
  ble.readCharacteristic = async () => freshDiscovery();
  const old = new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, bootVerifyTimeoutMs: 1000,
    onProgress: (value) => {
      if (value.phase === "verifying") {
        old.retire();
      }
    },
  });
  const oldRun = old.run();
  while (!ble.writes.some((write) => write.bytes[0] === 5)) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const writesAtNew = ble.writes.length;
  const phases: DfuProgress[] = [];
  await new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, sdSize: 128, blSize: 64, expectBeacon: true, bootVerifyTimeoutMs: 150,
    onProgress: (value) => phases.push(value),
  }).run();
  await oldRun;
  assert.equal(phases.at(-1)?.phase, "success");
  assert.deepEqual(commandsOf(ble, writesAtNew), [3, 1, 2, 5], "only the new session's own ABORT, SELECT, START, FINISH");
});

/** Calls `onFinish` right after FINISH is written, before the proxy's IDLE acknowledgement is handled. */
class FinishHookBle extends FakeBle {
  onFinish: () => void = () => undefined;
  async writeCharacteristic(uuid: string, value: ArrayBuffer, withoutResponse = false): Promise<void> {
    await super.writeCharacteristic(uuid, value, withoutResponse);
    if (uuid === GDFU_CHAR_UUIDS.command && new Uint8Array(value)[0] === 5) {
      this.onFinish();
    }
  }
}

test("cancel at the FINISH acknowledgement boundary never reports an accepted image as cancelled", async () => {
  const ble = new FinishHookBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, bootVerifyTimeoutMs: 50, onProgress: (value) => phases.push(value),
  });
  ble.onFinish = () => session.cancel(); // the IDLE ACK is already queued
  await session.run();
  assert.equal(phases.at(-1)?.phase, "success");
  assert.ok(!phases.some((value) => value.phase === "cancelled"));
  const commands = commandsOf(ble);
  assert.equal(commands.lastIndexOf(3), 0, "no ABORT after the pre-session reset");
});

test("cancel before FINISH still stops the transfer without sending FINISH", async () => {
  const ble = new FakeBle();
  discoveryAfterSelection(emptyDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, bootVerifyTimeoutMs: 50,
    onProgress: (value) => {
      phases.push(value);
      if (value.phase === "streaming" && value.confirmedBytes > 4) {
        session.cancel(); // last chunk confirmed, FINISH not written yet
      }
    },
  });
  await session.run();
  assert.equal(phases.at(-1)?.phase, "cancelled");
  assert.equal(phases.at(-1)?.validated, false);
  const commands = commandsOf(ble);
  assert.ok(!commands.includes(5), "no FINISH");
  assert.equal(commands.at(-1), 3, "ABORT clears the open session");
});

test("only a cancel after START reports that the firmware may be erased", async () => {
  for (const [phase, startSent] of [["selecting", false], ["starting", true], ["streaming", true]] as const) {
    const ble = new FakeBle();
    const phases: DfuProgress[] = [];
    const session = new DfuSession(ble as unknown as GdfuBle, {
      target, initData, appData,
      onProgress: (value) => {
        phases.push(value);
        if (value.phase === phase) {
          session.cancel();
        }
      },
    });
    await session.run();
    assert.equal(phases.at(-1)?.phase, "cancelled");
    assert.equal(phases.at(-1)?.startSent, startSent, phase);
    assert.equal(commandsOf(ble).includes(2), startSent, phase);
  }
});

test("a retry cancelled before START remembers that an earlier session erased the target", async () => {
  const phases: DfuProgress[] = [];
  const session = new DfuSession(new FakeBle() as unknown as GdfuBle, {
    target, initData, appData, alreadyErased: true,
    onProgress: (value) => {
      phases.push(value);
      session.cancel();
    },
  });
  await session.run();
  assert.equal(phases.at(-1)?.startSent, true);
});

test("DfuSession waits for the next beacon when the discovery entry has expired", async () => {
  const ble = new FakeBle();
  let reads = 0;
  ble.readCharacteristic = async () => (++reads === 2 ? liveDiscovery() : emptyDiscovery());
  const phases: DfuProgress[] = [];
  await new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, bootVerifyTimeoutMs: 50, onProgress: (value) => phases.push(value),
  }).run();
  assert.equal(phases.at(-1)?.phase, "success");
});

test("DfuSession reports a target that stays silent, and cancel works during the wait", async () => {
  const run = async (cancel: boolean): Promise<DfuProgress | undefined> => {
    const ble = new FakeBle();
    const phases: DfuProgress[] = [];
    const session = new DfuSession(ble as unknown as GdfuBle, {
      target, initData, appData, beaconWaitMs: 50, onProgress: (value) => phases.push(value),
    });
    ble.readCharacteristic = async () => {
      if (cancel) {
        session.cancel();
      }
      return emptyDiscovery();
    };
    await session.run().catch(() => undefined);
    assert.ok(!commandsOf(ble).includes(1), "no SELECT");
    return phases.at(-1);
  };
  assert.equal(((await run(false))?.error as { key?: string }).key, "errTargetGone");
  assert.equal((await run(true))?.phase, "cancelled");
});

test("progress carries the session's package kind for the result text", async () => {
  const runKind = async (options: { sdSize?: number; blSize?: number; expectBeacon?: boolean }) => {
    const ble = new FakeBle();
    discoveryAfterSelection(options.expectBeacon ? freshDiscovery : emptyDiscovery)(ble);
    const phases: DfuProgress[] = [];
    await new DfuSession(ble as unknown as GdfuBle, {
      target, initData, appData, bootVerifyTimeoutMs: 50, ...options, onProgress: (value) => phases.push(value),
    }).run();
    assert.equal(phases.at(-1)?.phase, "success");
    return resultMessages(phases.at(-1)!);
  };
  // Firmware first, then the next session flashes a GDFU bootloader: each result follows its own session.
  assert.deepEqual(await runKind({}), { bootOk: "verifyBootOk", success: "dfuSuccess" });
  assert.deepEqual(await runKind({ sdSize: 128, blSize: 64, expectBeacon: true }), {
    bootOk: "verifyBootBootloaderOk",
    success: "dfuSuccessBootloader",
  });
  assert.deepEqual(await runKind({ sdSize: 128, blSize: 64, expectBeacon: false }), {
    bootOk: "verifyBootNoBeacon",
    success: "dfuSuccessBootloaderNoRadio",
  });
});

test("encodeStartPayload sets SoftDevice/bootloader mode and sizes", () => {
  const view = new DataView(encodeStartPayload(0, 151016, 39000));
  assert.equal(view.getUint8(0), 0x03);
  assert.equal(view.getUint32(4, true), 151016);
  assert.equal(view.getUint32(8, true), 39000);
  assert.equal(view.getUint32(12, true), 0);
});

test("encodeStartPayload word-aligns the image size like the flasher", () => {
  const start = encodeStartPayload(193);
  assert.equal(new DataView(start).getUint32(12, true), 196);
  assert.equal(new DataView(encodeStartPayload(192)).getUint32(12, true), 192);
});

test("DfuSession reports failed phase when subscribeStatus throws", async () => {
  const ble = new FakeBle();
  ble.subscribeStatus = async () => {
    throw new Error("CCCD write failed");
  };
  const progress: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    onProgress: (value) => progress.push(value),
  });

  await assert.rejects(session.run(), /CCCD write failed/);
  assert.equal(progress.at(-1)?.phase, "failed");
});

test("DfuSession aborts proxy after an unsuccessful transfer", async () => {
  const ble = new FakeBle();
  ble.readCharacteristic = async () => {
    throw new Error("target discovery read failed");
  };
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    onProgress: () => undefined,
  });

  await assert.rejects(session.run(), /target discovery read failed/);

  const aborts = ble.writes.filter(
    (write) => write.uuid === GDFU_CHAR_UUIDS.command && !write.withoutResponse,
  );
  assert.equal(
    aborts.length,
    2,
    "failure must clear both initial stale state and failed session state",
  );
});

test("DfuSession preserves transfer failure when notification cleanup loses connection", async () => {
  const ble = new FakeBle();
  ble.readCharacteristic = async () => {
    throw new Error("target discovery read failed");
  };
  ble.subscribeStatus = async () => {
    return async () => {
      throw new Error("Not connected to device.");
    };
  };
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    onProgress: () => undefined,
  });

  await assert.rejects(session.run(), /target discovery read failed/);
});

test("DfuSession emits streaming progress only when confirmedBytes advances", async () => {
  const appData = new Uint8Array(4 * 192);
  const ble = new FakeBle(appData.length);
  discoveryAfterSelection(emptyDiscovery)(ble);
  const phases: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    bootVerifyTimeoutMs: 150,
    onProgress: (value) => phases.push(value),
  });

  await session.run();

  const confirmed = phases
    .filter((value) => value.phase === "streaming")
    .map((value) => value.confirmedBytes);
  assert.deepEqual(confirmed, [...new Set(confirmed)]);
});

test("DfuSession reads STATUS after notification silence", async () => {
  const ble = new FakeBle();
  ble.readStatus = async () => {
    ble.statusReads += 1;
    return {
      state: ProxyState.Streaming,
      acceptedBytes: 0,
      confirmedBytes: 1,
      lastError: 0,
      ackRssi: null,
    };
  };
  const session = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData,
    appData,
    onProgress: () => undefined,
  });
  const waitForStatus = (
    session as unknown as {
      waitForStatus(
        predicate: (frame: { confirmedBytes: number }) => boolean,
        timeoutMs: number,
      ): Promise<{ confirmedBytes: number } | null>;
    }
  ).waitForStatus.bind(session);

  const frame = await waitForStatus((status) => status.confirmedBytes === 1, 300);

  assert.equal(frame?.confirmedBytes, 1);
  assert.equal(ble.statusReads, 1);
});

/** The proxy answers START only after `answerMs`: Streaming, or an error when `code` is not 0. */
class SlowStartBle extends FakeBle {
  linkLost = false;

  constructor(private readonly answerMs: number, private readonly code = 0) {
    super();
  }

  async writeCharacteristic(uuid: string, value: ArrayBuffer, withoutResponse = false): Promise<void> {
    if (uuid !== GDFU_CHAR_UUIDS.command || new Uint8Array(value)[0] !== Command.StartDfu) {
      return super.writeCharacteristic(uuid, value, withoutResponse);
    }
    this.writes.push({ uuid, withoutResponse, bytes: [...new Uint8Array(value)] });
    setTimeout(() => this.emit({
      state: this.code ? ProxyState.Error : ProxyState.Streaming,
      acceptedBytes: 0, confirmedBytes: 0, lastError: this.code, ackRssi: null,
    }), this.answerMs);
  }

  async readStatus(): Promise<ProxyStatusFrame> {
    if (this.linkLost) throw new Error("GATT server is disconnected");
    return super.readStatus();
  }
}

/** Runs a session with a mocked clock. `at` runs one time, 40 s after START. Times count from START. */
async function runSlowStart(t: TestContext, ble: SlowStartBle, at: (session: DfuSession) => void = () => undefined) {
  discoveryAfterSelection(emptyDiscovery)(ble);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const progress: DfuProgress[] = [];
  const phaseAt: Partial<Record<DfuProgress["phase"], number>> = {};
  let begin = 0;
  const session: DfuSession = new DfuSession(ble as unknown as GdfuBle, {
    target, initData, appData, bootVerifyTimeoutMs: 10,
    onProgress: (value) => {
      progress.push(value);
      if (value.phase === "starting") {
        begin = Date.now();
        setTimeout(() => at(session), 40_000);
      }
      phaseAt[value.phase] ??= Date.now() - begin;
    },
  });
  let endedAt = -1;
  let error: unknown;
  void session.run().catch((cause) => (error = cause)).then(() => (endedAt = Date.now() - begin));
  while (endedAt < 0) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(50);
  }
  t.mock.timers.reset();
  return { progress, phaseAt, endedAt, error };
}

test("START: the session waits for as long as the proxy can try", async (t) => {
  // 105.8 s: the last START try and then the 30 s session limit of the proxy.
  for (const answerMs of [60_000, 105_800]) {
    const { progress, phaseAt } = await runSlowStart(t, new SlowStartBle(answerMs));
    assert.equal(progress.at(-1)?.phase, "success", `answer after ${answerMs} ms`);
    assert.ok(phaseAt.init! >= answerMs && phaseAt.init! <= answerMs + 100, `${phaseAt.init} ms`);
  }
});

test("START: an error status ends the wait immediately", async (t) => {
  const { error, endedAt } = await runSlowStart(t, new SlowStartBle(40_000, 13));
  assert.equal((error as { key?: string }).key, "errStartFailed");
  assert.ok(endedAt >= 40_000 && endedAt <= 40_150, `${endedAt} ms`);
});

test("START: cancel ends the wait immediately and sends ABORT", async (t) => {
  const ble = new SlowStartBle(100_000);
  const { progress, endedAt } = await runSlowStart(t, ble, (session) => session.cancel());
  assert.equal(progress.at(-1)?.phase, "cancelled");
  assert.ok(endedAt >= 40_000 && endedAt <= 40_150, `${endedAt} ms`);
  assert.deepEqual(commandsOf(ble), [3, 1, 2, 3]);
});

test("START: a disconnection ends the wait immediately", async (t) => {
  // The app retires the session on the disconnect event.
  const retired = new SlowStartBle(100_000);
  const quiet = await runSlowStart(t, retired, (session) => session.retire());
  assert.ok(quiet.endedAt >= 40_000 && quiet.endedAt <= 40_150, `${quiet.endedAt} ms`);
  assert.deepEqual(commandsOf(retired), [3, 1, 2], "no command after the disconnection");

  // The event can be late: then the next STATUS read fails.
  const lost = new SlowStartBle(100_000);
  const failed = await runSlowStart(t, lost, () => (lost.linkLost = true));
  assert.match(String(failed.error), /disconnected/);
  assert.ok(failed.phaseAt.failed! <= 45_500, `${failed.phaseAt.failed} ms`);
});

test("START: no answer is a timeout after the full time", async (t) => {
  const { error, phaseAt } = await runSlowStart(t, new SlowStartBle(1_000_000));
  assert.equal((error as { key?: string }).key, "errStartTimeout");
  assert.ok(phaseAt.failed! >= START_TIMEOUT_MS && phaseAt.failed! <= START_TIMEOUT_MS + 150, `${phaseAt.failed} ms`);
});

test("START rejection code 2 reads as busy target, not profile mismatch", () => {
  assert.match(translate("en-GB", startErrorText(2).key), /busy with previous session/);
  assert.match(translate("en-GB", startErrorText(14).key), /busy with previous session/);
  assert.match(translate("en-GB", startErrorText(3).key), /wrong or missing target/);
});

test("START rejection code 8 for a SoftDevice package points to an old bootloader", () => {
  assert.deepEqual(startErrorText(8, true), { key: "dfuErr8SoftDevice" });
  assert.deepEqual(startErrorText(8), { key: "dfuErr8" });
  assert.match(translate("en-GB", "dfuErr8SoftDevice"), /2026\.11\.3.*USB/);
});

test("errorText covers the incompatible-bootloader NACK", () => {
  assert.deepEqual(errorText(15), { key: "dfuErr15" });
  assert.match(translate("en-GB", "dfuErr15"), /board and band/);
  assert.doesNotMatch(translate("en-GB", "dfuErr15"), /confirm the downgrade/, "the UI offers no confirmation after a NACK");
  assert.match(translate("en-GB", "tutorialFlashBootloaderBody"), /_nosd\.zip/);
});

test("bootloader success text tells the user to reflash the firmware", () => {
  assert.match(translate("en-GB", "dfuSuccessBootloader"), /reflash the firmware/);
  assert.match(translate("en-GB", "dfuSuccessBootloaderNoRadio"), /USB or SWD/);
  assert.doesNotMatch(translate("en-GB", "dfuSuccessBootloaderNoRadio"), /listed as a target/);
  assert.match(translate("en-GB", "verifyBootNoBeacon"), /no radio DFU/);
  assert.match(translate("en-GB", "verifyBootUnconfirmed"), /another board or band/);
  assert.match(translate("en-GB", "dfuUnverifiedBootloader"), /reflash the firmware/);
});

test("errorText explains the radio bootloader-only rejection", () => {
  assert.match(translate("en-GB", "dfuErr8"), /_nosd/);
});

for (const forceBootloader of [false, true]) {
  test(`FINISH_DFU carries the force flag only when forced (${forceBootloader})`, async () => {
    const ble = new FakeBle();
    discoveryAfterSelection(emptyDiscovery)(ble);
    await new DfuSession(ble as unknown as GdfuBle, {
      target, initData, appData, forceBootloader, bootVerifyTimeoutMs: 10, onProgress: () => {},
    }).run();
    const finish = ble.writes.find((w) => w.uuid === GDFU_CHAR_UUIDS.command && w.bytes[0] === 5);
    assert.deepEqual(finish?.bytes, forceBootloader ? [5, 1] : [5]);
  });
}

test("forced bootloader downgrade succeeds without a GFSK beacon and fails if one returns", async () => {
  for (const [discovery, expectFailure] of [[emptyDiscovery, false], [freshDiscovery, true]] as const) {
    const ble = new FakeBle();
    discoveryAfterSelection(discovery)(ble);
    const run = new DfuSession(ble as unknown as GdfuBle, {
      target, initData, appData, sdSize: 96, blSize: 96, forceBootloader: true, expectBeacon: false,
      bootVerifyTimeoutMs: 50, onProgress: () => {},
    }).run();
    if (expectFailure) {
      await assert.rejects(run, (error: unknown) => (error as { key?: string }).key === "errBootFallback");
    } else {
      await run;
    }
  }
});

test("REBOOT_TO_APP is opcode 6 with no payload, as the Companion Bootloader expects", () => {
  assert.deepEqual([...new Uint8Array(encodeCommand(Command.RebootToApp))], [0x06]);
});
