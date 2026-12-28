/** DATA and FINISH on a link that loses frames in groups, against a model of the proxy and the target. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { GDFU_CHAR_UUIDS, ProxyState, type GdfuBle, type ProxyStatusFrame } from "./bluetooth";
import { DfuSession, PROXY_SESSION_WAIT_MS, type DfuProgress, type DfuSessionOptions } from "./dfu";

const target = { targetId: 1, profile: 1, rssi: -60, ttlSeconds: 5, board: 1 };
const initData = new Uint8Array(14).fill(1);
const appData = new Uint8Array(192 * 40);
const SESSION_MS = 30_000;
const FINISH_ROUND_MS = 10_000; // 5 tries of 2 s in every proxy
const FINISH_ACK_WINDOW_MS = 12_000;

/** Time until error 13 on DATA. Then the proxy keeps the chunks and starts again by itself. */
const PROXIES = {
  "2026.11.1 to 2026.12.3 (5 x 2 s)": 10_000,
  "2026.12.4 (40 x 100 ms)": 5_000,
};
const [RELEASED, CURRENT] = Object.values(PROXIES);

interface Outage {
  on: "data" | "finish";
  /** Starts at the first DATA with this number of confirmed bytes, or at the first FINISH. */
  at?: number;
  ms: number;
  /** The target hears the frames, and only its replies are lost. */
  repliesOnly?: boolean;
}

/** Follows loop() of gdfu-proxy and gdfu_proxy_poll() of the Companion Bootloader in steps of 50 ms. */
class WeakLink {
  readonly commands: number[][] = [];
  /** The proxy reports nothing more. */
  frozen = false;
  linkLost = false;
  silentSince = 0;
  refused = 0;
  private status: ProxyStatusFrame = { state: ProxyState.Idle, acceptedBytes: 0, confirmedBytes: 0, lastError: 0, ackRssi: null };
  private listener: ((frame: ProxyStatusFrame) => void) | null = null;
  private queue: number[] = [];
  private streaming = false;
  private lastPeer = 0;
  private roundAt = 0;
  private finishing = false;
  private finishedAt: number | null = null;
  private started = false;

  constructor(private readonly dataRoundMs: number, private readonly outage: Outage, private readonly returnsAsBootloader = false) {}

  private publish(state: ProxyStatusFrame["state"], change: Partial<ProxyStatusFrame> = {}): void {
    this.status = { ...this.status, ...change, state };
    const frame = this.status;
    queueMicrotask(() => this.listener?.(frame));
  }

  /** clearTransfer() and then the status. */
  clear(state: ProxyStatusFrame["state"], lastError: number): void {
    this.queue = [];
    this.streaming = this.finishing = false;
    this.publish(state, { acceptedBytes: 0, confirmedBytes: 0, lastError });
  }

  fail(lastError: number): void {
    this.publish(ProxyState.Error, { lastError });
  }

  private lost(on: Outage["on"]): boolean {
    const { outage } = this;
    if (outage.on === on && !this.silentSince && this.status.confirmedBytes >= (outage.at ?? 0)) this.silentSince = Date.now();
    return this.silentSince > 0 && Date.now() < this.silentSince + outage.ms;
  }

  private step = (): void => {
    setTimeout(this.step, 50);
    if (!this.streaming || this.frozen) return;
    const now = Date.now();
    if (now - this.lastPeer > SESSION_MS) return this.clear(ProxyState.Error, 4);
    if (this.finishing) {
      const lost = this.lost("finish");
      if (!lost || this.outage.repliesOnly) this.finishedAt ??= now;
      if (!lost && this.finishedAt !== null && now < this.finishedAt + FINISH_ACK_WINDOW_MS) return this.clear(ProxyState.Idle, 0);
      if (now - this.roundAt >= FINISH_ROUND_MS) {
        this.finishing = false;
        this.fail(13);
      }
    } else if (this.queue.length > 0) {
      if (!this.lost("data")) {
        this.lastPeer = this.roundAt = now;
        this.publish(ProxyState.Streaming, { confirmedBytes: this.status.confirmedBytes + this.queue.splice(0, 4).reduce((a, b) => a + b) });
      } else if (now - this.roundAt >= this.dataRoundMs) {
        this.roundAt = now;
        this.fail(13);
      }
    }
  };

  /** The target beacons when it never heard FINISH and closed its session, or when it runs a new GDFU bootloader. */
  private beacons(): boolean {
    if (!this.started) return true;
    const up = Date.now() >= this.silentSince + this.outage.ms;
    return up && (this.finishedAt === null
      ? Date.now() - this.lastPeer >= SESSION_MS
      : this.returnsAsBootloader && Date.now() >= this.finishedAt + FINISH_ACK_WINDOW_MS);
  }

  async setWriteQueueEnabled(): Promise<void> {}
  async subscribeStatus(listener: (frame: ProxyStatusFrame) => void): Promise<() => void> {
    this.listener = listener;
    return () => undefined;
  }
  async readStatus(): Promise<ProxyStatusFrame> {
    if (this.linkLost) throw new Error("GATT server is disconnected");
    return this.status;
  }
  async readCharacteristic(): Promise<DataView> {
    return new DataView(Uint8Array.from(this.beacons() ? [1, 0, 0, 0, 1, 1, 196, 0, 15, 1] : [0]).buffer);
  }
  async writeCharacteristic(uuid: string, value: ArrayBuffer): Promise<void> {
    if (uuid === GDFU_CHAR_UUIDS.dataStream) {
      if (this.queue.length === 0) this.roundAt = Date.now();
      assert.ok(this.queue.push(value.byteLength) <= 8, "the queue of the proxy has 8 chunks");
      return this.publish(ProxyState.Streaming, { acceptedBytes: this.status.acceptedBytes + value.byteLength });
    }
    const bytes = [...new Uint8Array(value)];
    this.commands.push(bytes);
    if (bytes[0] === 2) {
      this.started = this.streaming = true;
      this.lastPeer = Date.now();
      this.publish(ProxyState.Streaming);
      this.step();
    } else if (bytes[0] === 5) {
      if (this.finishing) {
        this.refused += 1;
        return this.publish(ProxyState.Busy);
      }
      this.finishing = true; // no status, so STATUS keeps an old error 13
      this.roundAt = Date.now();
    } else {
      this.clear(ProxyState.Idle, 0);
    }
  }
}

async function run(
  t: TestContext,
  ble: WeakLink,
  options: Partial<DfuSessionOptions> = {},
  /** Runs one time, 12 s after the start of the silence. */
  during: (session: DfuSession) => void = () => undefined,
) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const progress: DfuProgress[] = [];
  const session = new DfuSession(ble as unknown as GdfuBle, { target, initData, appData, onProgress: (value) => progress.push(value), ...options });
  let endedAt = 0;
  let error: { key?: string; params?: object } | undefined;
  let called = false;
  void session.run().catch((cause) => (error = cause)).finally(() => (endedAt = Date.now()));
  while (!endedAt) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(50);
    if (!called && ble.silentSince && Date.now() >= ble.silentSince + 12_000) {
      called = true;
      during(session);
    }
  }
  t.mock.timers.reset();
  return { progress, last: progress.at(-1)!, error, silence: endedAt - ble.silentSince };
}
const codes = (ble: WeakLink): number[] => ble.commands.map(([code]) => code);

for (const [name, round] of Object.entries(PROXIES)) {
  test(`DATA silence of 21 s with error 13 in between: the update continues, proxy ${name}`, async (t) => {
    for (const at of [0, 14, 4000]) { // init packet, first chunk, in the image
      const ble = new WeakLink(round, { on: "data", at, ms: 21_000 });
      const { progress, last, error } = await run(t, ble);
      assert.equal(error, undefined, `silence at ${at}`);
      assert.equal(last.phase, "success");
      assert.deepEqual(codes(ble), [3, 1, 2, 5], "the proxy continues without a command");
      const notices = progress.filter((p) => p.retrying);
      assert.equal(notices.length, 1, "the screen shows the silence");
      assert.equal(notices[0].phase, at === 0 ? "init" : "streaming");
      assert.equal(progress[progress.indexOf(notices[0]) + 1].retrying, false, "the notice goes away");
    }
  });

  test(`DATA silence without end: error 4 of the proxy ends the update, proxy ${name}`, async (t) => {
    const { last, error, silence } = await run(t, new WeakLink(round, { on: "data", at: 4000, ms: Infinity }));
    assert.equal(error?.key, "errTarget");
    assert.deepEqual(error?.params, { reason: { key: "dfuErr4" } });
    assert.ok(silence >= SESSION_MS - 100 && silence <= SESSION_MS + 300, `${silence} ms`);
    assert.equal(last.phase, "failed");
    assert.equal(last.startSent, true, "the firmware is erased");
    assert.equal(last.validated, false);
    assert.equal(last.retrying, false);
  });

  test(`FINISH lost for 8 s, 20 s and 22 s: the update completes, proxy ${name}`, async (t) => {
    for (const [ms, sent] of [[8_000, 1], [20_000, 2], [22_000, 3]]) {
      const ble = new WeakLink(round, { on: "finish", ms });
      const { progress, last, error } = await run(t, ble, { sdSize: 96, blSize: 96, forceBootloader: true, expectBeacon: false });
      assert.equal(error, undefined);
      assert.equal(last.phase, "success");
      assert.equal(last.validated, true);
      const finishes = ble.commands.filter(([code]) => code === 5);
      assert.equal(finishes.length, sent);
      assert.equal(ble.refused, 0, "no FINISH during a round of the proxy");
      assert.ok(finishes.every((bytes) => bytes.length === 2 && bytes[1] === 1), "each FINISH has the force flag");
      assert.ok(progress.some((p) => p.phase === "finishing" && p.retrying));
    }
  });
}

test("DATA: the time limit ends the wait when the proxy reports nothing", async (t) => {
  const ble = new WeakLink(CURRENT, { on: "data", at: 4000, ms: Infinity });
  const { error, silence } = await run(t, ble, {}, () => (ble.frozen = true));
  assert.equal(error?.key, "errStalled");
  assert.ok(silence >= PROXY_SESSION_WAIT_MS - 100 && silence <= PROXY_SESSION_WAIT_MS + 5_500, `${silence} ms`);
});

test("DATA: an error that the proxy cannot repair ends the wait immediately", async (t) => {
  const cases: [string, (ble: WeakLink) => void][] = [
    ["dfuErr11", (ble) => ble.fail(11)],
    ["dfuErr13", (ble) => ble.clear(ProxyState.Error, 13)], // the proxy closed the session
  ];
  for (const [key, fail] of cases) {
    const ble = new WeakLink(CURRENT, { on: "data", at: 4000, ms: Infinity });
    const { error, silence, last } = await run(t, ble, {}, () => fail(ble));
    assert.deepEqual(error?.params, { reason: { key } });
    assert.ok(silence <= 12_300, `${silence} ms`);
    assert.equal(last.startSent, true);
  }
});

test("DATA: Cancel and a disconnection end the silence immediately", async (t) => {
  const make = (): WeakLink => new WeakLink(CURRENT, { on: "data", at: 4000, ms: Infinity });
  const cancelled = make();
  const first = await run(t, cancelled, {}, (session) => session.cancel());
  assert.equal(first.last.phase, "cancelled");
  assert.equal(first.last.startSent, true, "the erase warning stays");
  assert.ok(first.silence <= 12_400, `${first.silence} ms`);
  assert.deepEqual(codes(cancelled), [3, 1, 2, 3]);

  const retired = make();
  const second = await run(t, retired, {}, (session) => session.retire());
  assert.ok(second.silence <= 12_200, `${second.silence} ms`);
  assert.deepEqual(codes(retired), [3, 1, 2], "no command after the disconnection");

  const lost = make();
  const third = await run(t, lost, {}, () => (lost.linkLost = true));
  assert.match(String(third.error), /disconnected/);
  assert.equal(third.last.startSent, true);
});

test("FINISH: the target completed but no ACK arrived: not a failure and not a success", async (t) => {
  for (const round of [RELEASED, CURRENT]) {
    const ble = new WeakLink(round, { on: "finish", ms: 25_000, repliesOnly: true });
    const { last, error } = await run(t, ble);
    assert.equal(error, undefined);
    assert.equal(last.phase, "unverified");
    assert.equal(last.validated, false, "the app has no proof");
    assert.equal(last.startSent, true);
    assert.deepEqual(codes(ble).filter((code) => code !== 5), [3, 1, 2], "no ABORT");
  }
});

test("FINISH never arrived: a beacon proves the failure, silence proves nothing", async (t) => {
  const back = await run(t, new WeakLink(CURRENT, { on: "finish", ms: 31_000 }));
  assert.equal(back.error?.key, "errBootFallback");
  assert.equal(back.last.phase, "failed");
  assert.equal(back.last.startSent, true);

  const silent = await run(t, new WeakLink(CURRENT, { on: "finish", ms: Infinity }));
  assert.equal(silent.error, undefined);
  assert.equal(silent.last.phase, "unverified");
});

test("FINISH without an ACK on a bootloader update: a beacon can come from the old bootloader", async (t) => {
  const options = { sdSize: 96, blSize: 96, expectBeacon: true, expectedBoard: 1 };
  const outages: Outage[] = [
    { on: "finish", ms: 25_000, repliesOnly: true }, // completed: the beacon is from the new one
    { on: "finish", ms: 31_000 }, // not completed: the beacon is from the old one
    { on: "finish", ms: Infinity },
  ];
  for (const outage of outages) {
    const { last, error } = await run(t, new WeakLink(CURRENT, outage, true), options);
    assert.equal(error, undefined);
    assert.equal(last.phase, "unverified");
  }
});
