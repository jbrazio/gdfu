import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import vectors from "../tests/test-vectors.json";
import { deriveKeys, fingerprint, sealImage, sealStart } from "./auth";
import { GDFU_CHAR_UUIDS, ProxyState, type GdfuBle, type ProxyStatusFrame } from "./bluetooth";
import { DfuSession, encodeStartPayload, errorText, type DfuProgress, type DfuSessionOptions } from "./dfu";
import { storeUsedChallenge } from "./reset";

const { auth } = vectors;
const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
const hex = (value: ArrayLike<number>): string => Buffer.from(Array.from(value)).toString("hex").toUpperCase();
const ID = parseInt(auth.target_id, 16);
const KEY = bytes(auth.key);
const INIT = bytes(auth.data[0].plain);
const target = { targetId: ID, profile: 2, rssi: -60, ttlSeconds: 5, board: 5 };
const challengeOf = (n: number): Uint8Array => new Uint8Array(16).fill(n);

/** Proxy and target as one fake. Time comes from the mocked Date. */
class FakeProxy {
  readonly writes: { uuid: string; bytes: number[]; at: number }[] = [];
  readonly reads: string[] = [];
  hasAuth = true;
  caps = 0x03;
  key: Uint8Array | null = KEY;
  challenge: () => Uint8Array = () => bytes(auth.challenge);
  /** Result of each START: 0 accepts it, another value is the NACK code. */
  startCodes: number[] = [];
  /** Time until the answer to each START; 0 when not set. */
  startDelays: number[] = [];
  /** Overrides the TARGET_AUTH value. */
  targetAuth: (() => Uint8Array) | null = null;
  live: () => boolean = () => true;
  /** A protected target answers ABORT in an open session with NACK 16; the proxy can report it as an error. */
  abortCode = 0;
  private selected = false;
  private confirmed = 0;
  private finished = false;
  private listener: ((frame: ProxyStatusFrame) => void) | null = null;

  private emit(state: number, lastError = 0): void {
    const frame = { state, acceptedBytes: this.confirmed, confirmedBytes: this.confirmed, lastError, ackRssi: null };
    queueMicrotask(() => this.listener?.(frame));
  }

  async setWriteQueueEnabled(): Promise<void> {}

  async hasCharacteristic(uuid: string): Promise<boolean> {
    assert.equal(uuid, GDFU_CHAR_UUIDS.targetAuth);
    return this.hasAuth;
  }

  async subscribeStatus(listener: (frame: ProxyStatusFrame) => void): Promise<() => void> {
    this.listener = listener;
    return () => undefined;
  }

  async readStatus(): Promise<null> {
    return null;
  }

  async readCharacteristic(uuid: string): Promise<DataView> {
    this.reads.push(uuid);
    if (uuid === GDFU_CHAR_UUIDS.discovery) {
      const entry = [...bytes(auth.target_id), 2, 196, 0, 5, 5, ...(this.hasAuth ? [this.caps] : [])];
      return new DataView(Uint8Array.from(this.live() && !this.finished ? [1, ...entry] : [0]).buffer);
    }
    assert.equal(uuid, GDFU_CHAR_UUIDS.targetAuth);
    assert.ok(this.hasAuth, "a released proxy has no TARGET_AUTH");
    const value = this.targetAuth
      ? this.targetAuth()
      : this.selected
        ? Uint8Array.of(...bytes(auth.target_id), this.caps, ...this.challenge(), ...(this.key ? fingerprint(this.key) : [0, 0, 0, 0]))
        : new Uint8Array(25);
    return new DataView(value.slice().buffer);
  }

  async writeCharacteristic(uuid: string, value: ArrayBuffer): Promise<void> {
    const data = [...new Uint8Array(value)];
    this.writes.push({ uuid, bytes: data, at: Date.now() });
    if (uuid === GDFU_CHAR_UUIDS.dataStream) {
      this.confirmed += data.length;
      return this.emit(ProxyState.Streaming);
    }
    if (data[0] === 2) {
      const code = this.startCodes.shift() ?? 0;
      this.confirmed = 0;
      this.selected = code === 0;
      const delay = this.startDelays.shift() ?? 0;
      const answer = (): void => this.emit(code === 0 ? ProxyState.Streaming : ProxyState.Error, code);
      if (delay > 0) setTimeout(answer, delay);
      else answer();
      return;
    }
    const open = this.confirmed > 0;
    this.selected = data[0] === 1;
    if (data[0] === 3 && open && this.abortCode) {
      this.confirmed = 0;
      return this.emit(ProxyState.Error, this.abortCode);
    }
    this.finished ||= data[0] === 5;
    this.emit(ProxyState.Idle);
  }

  commands(code: number): number[][] {
    return this.writes.filter((w) => w.uuid === GDFU_CHAR_UUIDS.command && w.bytes[0] === code).map((w) => w.bytes.slice(1));
  }
  get data(): string[] {
    return this.writes.filter((w) => w.uuid === GDFU_CHAR_UUIDS.dataStream).map((w) => hex(w.bytes));
  }
}

/** Runs a session with a mocked clock, so that the real 6 s and 45 s limits are tested. */
async function run(
  t: TestContext,
  ble: FakeProxy,
  options: Partial<DfuSessionOptions> = {},
  onProgress: (value: DfuProgress, session: DfuSession) => void = () => undefined,
): Promise<{ progress: DfuProgress[]; error: string | undefined; session: DfuSession }> {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const progress: DfuProgress[] = [];
  const session: DfuSession = new DfuSession(ble as unknown as GdfuBle, {
    target,
    initData: INIT,
    appData: bytes(auth.data[1].plain),
    onProgress: (value) => {
      progress.push(value);
      onProgress(value, session);
    },
    ...options,
  });
  let done = false;
  let error: unknown;
  void session.run().then(() => (done = true), (cause) => ((error = cause), (done = true)));
  while (!done) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(50);
  }
  t.mock.timers.reset();
  if (error && !(error as { key?: string }).key) throw error;
  return { progress, error: (error as { key?: string } | undefined)?.key, session };
}

test("a plain session writes the same bytes as before authenticated updates existed", async (t) => {
  const appData = Uint8Array.from({ length: 2001 }, (_, i) => (i * 7) & 0xff);
  for (const [hasAuth, caps] of [[false, 0], [true, 0], [true, 1]] as const) {
    const ble = Object.assign(new FakeProxy(), { hasAuth, caps });
    const { progress } = await run(t, ble, { appData });
    assert.equal(progress.at(-1)?.phase, "success");
    // Recorded with the session driver of master 42c8ad0.
    const log = ble.writes.map((w) => `${w.uuid.slice(-2)}:${hex(w.bytes)}`).join("\n");
    assert.equal(createHash("sha256").update(log).digest("hex"), "b7126877842dd3af7fcda3e7ac38915c36bf61b0df7bd0ab113934238e4ee4aa");
    assert.deepEqual(new Set(ble.reads), new Set([GDFU_CHAR_UUIDS.discovery]), "no TARGET_AUTH read");
  }
});

test("an authenticated session writes the bytes of the vectors", async (t) => {
  t.mock.method(crypto, "getRandomValues", (out: Uint8Array) => (out.set(bytes(auth.app_nonce)), out));
  // The START vector declares 4096 bytes, the DATA vector has 20: one session for each.
  const image = new Uint8Array(4096);
  image.set(bytes(auth.data[1].plain));
  const large = new FakeProxy();
  const { progress } = await run(t, large, { key: KEY, appData: image });
  assert.equal(progress.at(-1)?.phase, "success");
  assert.deepEqual(large.commands(2).map(hex), [auth.start.payload]);
  const keys = deriveKeys(KEY, bytes(auth.challenge), bytes(auth.app_nonce), ID);
  assert.deepEqual(large.data, sealImage(INIT, image, keys).map(hex));

  const small = new FakeProxy();
  await run(t, small, { key: KEY });
  assert.deepEqual(small.data, auth.data.map((entry) => entry.payload));
});

test("progress counts plain image bytes, and START carries the force flag", async (t) => {
  const appData = new Uint8Array(184 * 2 + 101);
  const ble = new FakeProxy();
  const { progress } = await run(t, ble, { key: KEY, appData, forceBootloader: true });
  const image = progress.filter((p) => p.phase === "streaming").map((p) => p.imageBytes);
  assert.equal(image[0], 0);
  assert.equal(image.at(-1), appData.length, "the padding does not count");
  assert.ok(progress.every((p) => p.totalBytes === appData.length && p.imageBytes <= appData.length));
  assert.equal(ble.commands(2)[0][16], 1);
  assert.deepEqual(ble.commands(5), [[1]]);

  const plain = Object.assign(new FakeProxy(), { caps: 0 });
  const result = await run(t, plain, { appData });
  assert.equal(result.progress.at(-1)?.imageBytes, appData.length);
});

test("the session refuses before START when key, node and proxy do not agree", async (t) => {
  const cases: [string, Partial<FakeProxy>, Uint8Array | null, string][] = [
    ["key, node without a key", { caps: 1 }, KEY, "errNodeNoKey"],
    ["no key, protected node", {}, null, "errKeyMissing"],
    ["key, released proxy", { hasAuth: false }, KEY, "errProxyNoAuth"],
    ["wrong key", { key: challengeOf(5) }, KEY, "errWrongKey"],
    ["node with damaged key slots", { key: null }, KEY, "errNodeKeyDamaged"],
    ["TARGET_AUTH all zero", { targetAuth: () => new Uint8Array(25) }, KEY, "errTargetAuth"],
    ["TARGET_AUTH too short", { targetAuth: () => new Uint8Array(24).fill(1) }, KEY, "errTargetAuth"],
    ["TARGET_AUTH empty", { targetAuth: () => new Uint8Array(0) }, KEY, "errTargetAuth"],
    ["TARGET_AUTH of another target", { targetAuth: () => Uint8Array.of(9, 9, 9, 9, 3, ...challengeOf(1), ...fingerprint(KEY)) }, KEY, "errTargetAuth"],
    ["TARGET_AUTH without the capability", { targetAuth: () => Uint8Array.of(...bytes(auth.target_id), 1, ...new Uint8Array(20)) }, KEY, "errNodeNoKey"],
  ];
  for (const [name, setup, key, expected] of cases) {
    const ble = Object.assign(new FakeProxy(), setup);
    const { error, progress } = await run(t, ble, { key });
    assert.equal(error, expected, name);
    assert.deepEqual(ble.commands(2), [], `${name}: no START`);
    assert.deepEqual(ble.data, [], `${name}: no firmware`);
    if (["key, node without a key", "no key, protected node", "key, released proxy"].includes(name)) {
      assert.deepEqual(ble.commands(1), [], `${name}: refused before SELECT`);
    }
    assert.equal(progress.at(-1)?.startSent, false, name);
  }
});

test("no key and a released proxy: NACK 16 reports the error without an erase warning", async (t) => {
  const ble = Object.assign(new FakeProxy(), { hasAuth: false, startCodes: [16] });
  const { error, progress } = await run(t, ble);
  assert.equal(error, "errStartFailed");
  assert.deepEqual((progress.at(-1)?.error as { params?: object }).params, { reason: { key: "dfuErr16" } });
  assert.equal(progress.at(-1)?.startSent, false);
  assert.equal(ble.commands(2).length, 1, "a plain session does not retry");
  assert.deepEqual(errorText(16), { key: "dfuErr16" });
});

const START_BODY = 28;
const sealedWith = (start: number[], challenge: Uint8Array): boolean => {
  const nonce = Uint8Array.from(start.slice(20, START_BODY));
  const keys = deriveKeys(KEY, challenge, nonce, ID);
  return hex(sealStart(new Uint8Array(encodeStartPayload(20)), 0, nonce, keys)) === hex(start);
};
const nonceOf = (start: number[]): string => hex(start.slice(20, START_BODY));

test("NACK 16 waits for the next beacon and retries one time with a new challenge and nonce", async (t) => {
  let n = 1;
  const ble = Object.assign(new FakeProxy(), { startCodes: [16], challenge: () => challengeOf(n) });
  const { progress } = await run(t, ble, { key: KEY }, () => {
    if (ble.commands(2).length === 1) n = 2;
  });
  assert.equal(progress.at(-1)?.phase, "success");
  const starts = ble.writes.filter((w) => w.bytes[0] === 2 && w.uuid === GDFU_CHAR_UUIDS.command);
  assert.equal(starts.length, 2);
  assert.ok(starts[1].at - starts[0].at >= 6000);
  assert.ok(sealedWith(ble.commands(2)[0], challengeOf(1)));
  assert.ok(sealedWith(ble.commands(2)[1], challengeOf(2)));
  assert.notEqual(nonceOf(ble.commands(2)[0]), nonceOf(ble.commands(2)[1]));
});

test("a second NACK 16 is an error and never an erase warning", async (t) => {
  for (const alreadyErased of [false, true]) {
    const ble = Object.assign(new FakeProxy(), { startCodes: [16, 16, 16] });
    const { error, progress } = await run(t, ble, { key: KEY, alreadyErased });
    assert.equal(error, "errStartFailed");
    assert.equal(ble.commands(2).length, 2);
    assert.equal(progress.at(-1)?.startSent, alreadyErased, "only an earlier session can have erased it");
    assert.equal(progress.at(-1)?.usedChallenge, null, "a refused START does not use the challenge");
  }
});

/** The proxy repeats the same sealed START; its last try goes out after 60.8 s, when the 60 s challenge is old. */
test("NACK 16 late in the START wait: a new challenge, a new seal and one retry", async (t) => {
  let begin = 0;
  const ble = Object.assign(new FakeProxy(), { startCodes: [16], startDelays: [60_900] });
  ble.challenge = () => challengeOf(Date.now() - begin < 60_000 ? 1 : 2);
  const { progress } = await run(t, ble, { key: KEY }, () => (begin ||= Date.now()));
  assert.equal(progress.at(-1)?.phase, "success");
  assert.equal(ble.commands(2).length, 2);
  assert.ok(sealedWith(ble.commands(2)[0], challengeOf(1)));
  assert.ok(sealedWith(ble.commands(2)[1], challengeOf(2)));
  assert.notEqual(nonceOf(ble.commands(2)[0]), nonceOf(ble.commands(2)[1]));
});

test("a late NACK 16 keeps the erase warning", async (t) => {
  // The target can accept a try, lose the ACK, close the session after 30 s and refuse a later try.
  for (const [delay, startSent] of [[20_000, false], [45_700, true]] as const) {
    const ble = Object.assign(new FakeProxy(), { startCodes: [16, 16, 16], startDelays: [delay] });
    const { error, progress } = await run(t, ble, { key: KEY });
    assert.equal(error, "errStartFailed");
    assert.equal(ble.commands(2).length, 2, "one retry only");
    assert.equal(progress.at(-1)?.startSent, startSent, `NACK 16 after ${delay} ms`);
  }
});

test("a cancel during the wait after NACK 16 gives no erase warning", async (t) => {
  const ble = Object.assign(new FakeProxy(), { startCodes: [16] });
  const { progress } = await run(t, ble, { key: KEY }, (value, session) => {
    if (value.phase === "waiting") session.cancel();
  });
  assert.equal(progress.at(-1)?.phase, "cancelled");
  assert.equal(progress.at(-1)?.startSent, false);
  assert.equal(ble.commands(2).length, 1);
});

test("two sessions never use the same nonce", async (t) => {
  const first = new FakeProxy();
  const second = new FakeProxy();
  await run(t, first, { key: KEY });
  await run(t, second, { key: KEY });
  assert.notEqual(nonceOf(first.commands(2)[0]), nonceOf(second.commands(2)[0]));
  assert.notEqual(first.data[1], second.data[1]);
});

/** Cancels a session after START and returns the challenge that a retry must not see again. */
async function cancelledChallenge(t: TestContext): Promise<Uint8Array> {
  const { progress } = await run(t, Object.assign(new FakeProxy(), { challenge: () => challengeOf(1) }), { key: KEY }, (value, session) => {
    if (value.phase === "streaming") session.cancel();
  });
  assert.equal(progress.at(-1)?.phase, "cancelled");
  assert.equal(progress.at(-1)?.startSent, true);
  assert.deepEqual(progress.at(-1)?.usedChallenge, challengeOf(1));
  return progress.at(-1)!.usedChallenge!;
}

test("a retry waits for a different challenge", async (t) => {
  const usedChallenge = await cancelledChallenge(t);
  const ble = new FakeProxy();
  let begin = 0;
  const elapsed = (): number => Date.now() - begin;
  // The cached entry expires after 15 s; the target is back with a new challenge after 20 s.
  ble.live = () => elapsed() < 15_000 || elapsed() >= 20_000;
  ble.challenge = () => challengeOf(elapsed() < 20_000 ? 1 : 2);
  const { progress } = await run(t, ble, { key: KEY, usedChallenge, alreadyErased: true }, () => (begin ||= Date.now()));
  assert.equal(progress.at(-1)?.phase, "success");
  assert.ok(progress.some((p) => p.phase === "waiting"), "the screen shows the wait");
  const [start] = ble.writes.filter((w) => w.bytes[0] === 2 && w.uuid === GDFU_CHAR_UUIDS.command);
  assert.ok(start.at - begin >= 20_000 && start.at - begin < 25_000, `${start.at - begin} ms`);
  assert.ok(sealedWith(ble.commands(2)[0], challengeOf(2)));
});

test("a retry continues after 45 s with the same challenge", async (t) => {
  const usedChallenge = await cancelledChallenge(t);
  const ble = Object.assign(new FakeProxy(), { challenge: () => challengeOf(1) });
  let begin = 0;
  const { progress } = await run(t, ble, { key: KEY, usedChallenge }, () => (begin ||= Date.now()));
  assert.equal(progress.at(-1)?.phase, "success");
  const [start] = ble.writes.filter((w) => w.bytes[0] === 2 && w.uuid === GDFU_CHAR_UUIDS.command);
  assert.ok(start.at - begin >= 44_000 && start.at - begin < 50_000, `${start.at - begin} ms`);
  assert.equal(ble.commands(2).length, 1);
});

test("a target that stays silent for the full wait is reported as gone", async (t) => {
  const ble = Object.assign(new FakeProxy(), { live: () => false });
  const { error } = await run(t, ble, { key: KEY, usedChallenge: challengeOf(1) });
  assert.equal(error, "errTargetGone");
  assert.equal(ble.commands(2).length, 0);
});

test("NACK 14 waits and tries again inside the 45 s, then it is an error", async (t) => {
  let begin = 0;
  const ble = Object.assign(new FakeProxy(), { startCodes: [14] });
  ble.challenge = () => challengeOf(Date.now() - begin < 30_000 ? 1 : 2);
  const { progress } = await run(t, ble, { key: KEY }, () => (begin ||= Date.now()));
  assert.equal(progress.at(-1)?.phase, "success");
  assert.equal(ble.commands(2).length, 2);
  assert.ok(sealedWith(ble.commands(2)[1], challengeOf(2)));

  const busy = Object.assign(new FakeProxy(), { startCodes: new Array(50).fill(14) });
  const result = await run(t, busy, { key: KEY });
  assert.equal(result.error, "errStartFailed");
  assert.equal(busy.commands(2).length, 2, "one START before the wait and one after it");
});

test("the session wipes the sealed image and keeps the caller's image", async (t) => {
  const appData = bytes(auth.data[1].plain);
  const { session } = await run(t, new FakeProxy(), { key: KEY, appData });
  const { sealed } = session as unknown as { sealed: Uint8Array[] };
  assert.equal(sealed.length, 2);
  assert.ok(sealed.every((chunk) => chunk.every((byte) => byte === 0)));
  assert.equal(hex(appData), auth.data[1].plain);
  assert.equal(hex(KEY), auth.key);
});

test("a cancel during the transfer ends clean when the target refuses ABORT, and the next session waits", async (t) => {
  for (const abortCode of [0, 16]) {
    let n = 1;
    const ble = Object.assign(new FakeProxy(), { abortCode, challenge: () => challengeOf(n) });
    const appData = new Uint8Array(4096);
    const first = await run(t, ble, { key: KEY, appData }, (value, session) => {
      if (value.phase === "streaming" && value.imageBytes > 0) session.cancel();
    });
    const last = first.progress.at(-1);
    assert.equal(last?.phase, "cancelled");
    assert.equal(first.error, undefined);
    assert.equal(last?.error, null, "no error 16 for the user");
    assert.equal(last?.startSent, true, "START was accepted, so the firmware is erased");
    assert.equal(ble.commands(3).length, 2, "one ABORT at the start and one for the cancel");
    assert.deepEqual(last?.usedChallenge, challengeOf(1));

    // The same proxy: the target is ready with a new challenge after 30 s.
    let begin = 0;
    const second = await run(t, ble, { key: KEY, usedChallenge: last?.usedChallenge, alreadyErased: last?.startSent }, () => {
      begin ||= Date.now();
      if (Date.now() - begin >= 30_000) n = 2;
    });
    assert.equal(second.progress.at(-1)?.phase, "success");
    assert.ok(second.progress.some((p) => p.phase === "waiting"));
    const starts = ble.writes.filter((w) => w.bytes[0] === 2 && w.uuid === GDFU_CHAR_UUIDS.command);
    assert.equal(starts.length, 2);
    assert.ok(starts[1].at - begin >= 30_000);
    assert.ok(sealedWith(ble.commands(2)[1], challengeOf(2)));
  }
});

/** Runs a session that ends early, then "Try again" as the page does; returns the time until the second START. */
async function tryAgainDelay(t: TestContext, ble: FakeProxy, onProgress?: Parameters<typeof run>[3]): Promise<number> {
  const stored = new Map<number, Uint8Array>();
  const first = await run(t, ble, { key: KEY }, (value, session) => {
    storeUsedChallenge(stored, ID, value.usedChallenge);
    onProgress?.(value, session);
  });
  assert.notEqual(first.progress.at(-1)?.phase, "success");
  const again = Object.assign(new FakeProxy(), { challenge: ble.challenge });
  let begin = 0;
  const second = await run(t, again, { key: KEY, usedChallenge: stored.get(ID) }, () => (begin ||= Date.now()));
  assert.equal(second.progress.at(-1)?.phase, "success");
  return again.writes.find((w) => w.uuid === GDFU_CHAR_UUIDS.command && w.bytes[0] === 2)!.at - begin;
}

test("Try again does not wait after the target refused START with NACK 16", async (t) => {
  const refused = Object.assign(new FakeProxy(), { startCodes: [16, 16] });
  assert.ok((await tryAgainDelay(t, refused)) < 1000);
  assert.equal(refused.commands(2).length, 2);

  const cancelled = Object.assign(new FakeProxy(), { startCodes: [16] });
  const delay = await tryAgainDelay(t, cancelled, (value, session) => {
    if (value.phase === "waiting") session.cancel();
  });
  assert.ok(delay < 1000, "cancel between the two STARTs");
});

test("Try again waits when the target can still have an open session", async (t) => {
  const dataFailure = new FakeProxy();
  dataFailure.writeCharacteristic = async (uuid, value) =>
    uuid === GDFU_CHAR_UUIDS.dataStream
      ? dataFailure["emit"](ProxyState.Error, 5)
      : FakeProxy.prototype.writeCharacteristic.call(dataFailure, uuid, value);
  const at = (phase: DfuProgress["phase"], action: "cancel" | "retire") => (value: DfuProgress, session: DfuSession) => {
    if (value.phase === phase) session[action]();
  };
  const cases: [string, FakeProxy, Parameters<typeof run>[3]?][] = [
    ["cancel after an accepted START", new FakeProxy(), at("streaming", "cancel")],
    ["link loss during DATA", new FakeProxy(), at("streaming", "retire")],
    ["link loss during START", new FakeProxy(), at("starting", "retire")],
    ["failure during DATA", dataFailure],
    ["START without an answer", Object.assign(new FakeProxy(), { startDelays: [1_000_000] })],
    ["accepted START after one NACK 16", Object.assign(new FakeProxy(), { startCodes: [16] }), at("streaming", "cancel")],
  ];
  for (const [name, ble, onProgress] of cases) {
    const delay = await tryAgainDelay(t, ble, onProgress);
    assert.ok(delay >= 44_000 && delay < 50_000, `${name}: ${delay} ms`);
  }
});
