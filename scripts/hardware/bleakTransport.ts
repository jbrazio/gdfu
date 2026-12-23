import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { GDFU_CHAR_UUIDS, parseStatus, type BleTransport, type GdfuBleEvents, type ProxyStatusFrame } from "@/lib/bluetooth";

type Reply = { id: number; ok?: boolean; error?: string; data?: string; rssi?: number | null };

/** BleTransport over BlueZ through scripts/hardware/ble_bridge.py, so the real GdfuBle/DfuSession run from Node. */
export class BleakTransport implements BleTransport {
  isConnected = false;
  readonly name: string | null = null;
  private readonly child: ChildProcessByStdio<Writable, Readable, null>;
  private readonly pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  private readonly notify = new Map<string, Set<(data: Uint8Array) => void>>();
  private nextId = 1;

  constructor(private readonly address: string, private readonly events: Partial<GdfuBleEvents> = {}) {
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "ble_bridge.py");
    this.child = spawn("python3", ["-u", script], { stdio: ["pipe", "pipe", "inherit"] });
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      const msg = JSON.parse(line) as Reply & { event?: string; uuid?: string };
      if (msg.event === "notify" && msg.uuid && msg.data) {
        const bytes = Uint8Array.from(Buffer.from(msg.data, "hex"));
        this.notify.get(msg.uuid.toLowerCase())?.forEach((cb) => cb(bytes));
        return;
      }
      if (msg.event === "disconnected") {
        this.isConnected = false;
        this.events.onConnectionChanged?.("disconnected");
        this.events.onUnexpectedDisconnect?.();
        return;
      }
      const waiter = this.pending.get(msg.id);
      if (waiter) {
        this.pending.delete(msg.id);
        msg.error ? waiter.reject(new Error(msg.error)) : waiter.resolve(msg);
      }
    });
  }

  private request(req: Record<string, unknown>): Promise<Reply> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ id, ...req }) + "\n");
    });
  }

  async connect(): Promise<void> {
    this.events.onConnectionChanged?.("connecting");
    await this.request({ op: "connect", address: this.address });
    this.isConnected = true;
    this.events.onConnectionChanged?.("connected");
  }

  expectDisconnect(): void {}

  async disconnect(): Promise<void> {
    if (this.isConnected) {
      await this.request({ op: "disconnect" });
    }
    this.isConnected = false;
  }

  /** Ends the bridge process; call once at the end of a run. */
  async close(): Promise<void> {
    await this.disconnect().catch(() => undefined);
    this.child.stdin.end();
    this.child.kill();
  }

  async read(uuid: string): Promise<DataView> {
    const reply = await this.request({ op: "read", uuid });
    const bytes = Uint8Array.from(Buffer.from(reply.data ?? "", "hex"));
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  async write(uuid: string, value: ArrayBuffer, withoutResponse: boolean): Promise<void> {
    await this.request({ op: "write", uuid, data: Buffer.from(value).toString("hex"), response: !withoutResponse });
  }

  async readRssi(): Promise<number | null> {
    return null;
  }

  /** The bridge does not expose GATT discovery; callers fall back to reading the characteristic. */
  async hasCharacteristic(): Promise<boolean> {
    throw new Error("GATT discovery is not available through the bleak bridge");
  }

  async subscribeStatus(onFrame: (frame: ProxyStatusFrame) => void): Promise<() => Promise<void>> {
    const uuid = GDFU_CHAR_UUIDS.status;
    const cb = (bytes: Uint8Array): void => {
      const frame = parseStatus(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      if (frame) {
        onFrame(frame);
        this.events.onStatus?.(frame);
      }
    };
    let set = this.notify.get(uuid);
    if (!set) {
      set = new Set();
      this.notify.set(uuid, set);
      await this.request({ op: "subscribe", uuid });
    }
    set.add(cb);
    return async () => {
      set.delete(cb);
      if (set.size === 0) {
        this.notify.delete(uuid);
        await this.request({ op: "unsubscribe", uuid }).catch(() => undefined);
      }
    };
  }
}
