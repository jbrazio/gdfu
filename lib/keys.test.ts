import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  KeyStore,
  confirmNewKey,
  formatKeyFile,
  keyStatus,
  parseKeyFile,
  saveKeyBackup,
  setKeyCommand,
  type KeyBackend,
} from "./keys";
import { MESSAGES } from "./i18n";
import { probeTargetAuth } from "./dfu";
import { GDFU_CHAR_UUIDS, type GdfuBle } from "./bluetooth";
import { NewKeyPanel } from "@/components/KeyDialog";
import capacitorConfig from "../capacitor.config";

// tsx compiles JSX to React.createElement; Next.js uses the automatic runtime.
(globalThis as { React?: typeof React }).React = React;

const ID = 0x01020304;
const key = Uint8Array.from({ length: 16 }, (_, i) => i);
const other = Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i);
const isUnreadable = (error: unknown) => (error as { key?: string }).key === "errKeysUnreadable";
const isKeyFileError = (error: unknown) => (error as { key?: string }).key === "errKeyFile";

function memory(): KeyBackend & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: async (name) => items.get(name) ?? null,
    setItem: async (name, value) => void items.set(name, value),
  };
}

test("the store keeps keys by target ID", async () => {
  const backend = memory();
  const store = new KeyStore(backend);
  assert.equal(await store.get(ID), null);
  assert.equal((await store.list()).size, 0);
  assert.equal(backend.items.size, 0, "a user without keys stores nothing");
  await store.set(ID, key);
  await store.set(0xfeedbeef, other);
  assert.deepEqual(await new KeyStore(backend).get(ID), key, "a new store reads the saved keys");
  assert.deepEqual([...(await store.list()).keys()], [ID, 0xfeedbeef]);
  await store.remove(ID);
  assert.equal(await store.get(ID), null);
  assert.deepEqual(await store.get(0xfeedbeef), other);
});

test("store operations at the same time do not lose a key", async () => {
  const backend = memory();
  const slow: KeyBackend = {
    getItem: async (name) => (await new Promise((resolve) => setTimeout(resolve, 2)), backend.getItem(name)),
    setItem: async (name, value) => (await new Promise((resolve) => setTimeout(resolve, 2)), backend.setItem(name, value)),
  };
  const store = new KeyStore(slow);
  await store.set(1, key);
  await Promise.all([store.set(2, key), store.remove(1), store.set(3, other)]);
  assert.deepEqual([...(await store.list()).keys()], [2, 3]);
  // One failed operation does not stop the next ones.
  const failing = new KeyStore({ getItem: slow.getItem, setItem: async () => Promise.reject(new Error("full")) });
  await assert.rejects(failing.set(4, key), /full/);
  await assert.rejects(failing.set(4, key), /full/);
  assert.equal((await failing.list()).size, 2);
});

test("a replacement keeps the old key until the user confirms the fingerprint", async () => {
  const store = new KeyStore(memory());
  await store.set(ID, key);
  assert.equal(await saveKeyBackup(ID, other, async () => false), false);
  assert.equal(await saveKeyBackup(ID, other, async () => true), true);
  assert.deepEqual(await store.get(ID), key, "the backup alone does not replace the key");
  const dialog = readFileSync("components/KeyDialog.tsx", "utf8");
  assert.match(dialog, /draft\.replace && draft\.saved[^;]*?keyStore\.set\(draft\.id, draft\.key\)/s);
});

test("export and import are a round trip", async () => {
  const from = new KeyStore(memory());
  await from.set(ID, key);
  await from.set(0xfeedbeef, other);
  const to = new KeyStore(memory());
  await to.set(7, other);
  await to.merge(parseKeyFile(formatKeyFile(await from.list())));
  assert.deepEqual(await to.get(ID), key);
  assert.deepEqual(await to.get(0xfeedbeef), other);
  assert.deepEqual(await to.get(7), other, "an import keeps the other keys");
});

test("a bad key file is refused", () => {
  const file = (keys: unknown, extra: object = {}) =>
    JSON.stringify({ type: "gdfu-keys", version: 1, keys, ...extra });
  const good = "000102030405060708090a0b0c0d0e0f";
  assert.equal(parseKeyFile(file({ "01020304": good })).size, 1);
  for (const bad of [
    "",
    "not json",
    "null",
    "[]",
    file({ "01020304": good }, { type: "other" }),
    file({ "01020304": good }, { version: 2 }),
    file(null),
    file([good]),
    file({ "1020304": good }),
    file({ "01020304": good.slice(2) }),
    file({ "01020304": `${good.slice(2)}zz` }),
    file({ "01020304": 5 }),
    file({ "01020304": "0".repeat(32) }),
    file({ "01020304": good, "00000005": "f".repeat(32) }),
  ]) {
    assert.throws(() => parseKeyFile(bad), isKeyFileError, bad);
  }
});

test("a store that cannot be read throws, so that no plain update can start", async () => {
  const backend = memory();
  await new KeyStore(backend).set(ID, key);
  for (const name of backend.items.keys()) backend.items.set(name, "damaged");
  await assert.rejects(new KeyStore(backend).get(ID), isUnreadable);
  await assert.rejects(new KeyStore(backend).get(5), isUnreadable, "also for a target without a key");
  await assert.rejects(new KeyStore(backend).set(ID, other), isUnreadable);
  await assert.rejects(new KeyStore(backend).remove(ID), isUnreadable);
  const locked = new KeyStore({ getItem: async () => Promise.reject(new Error("keystore locked")), setItem: backend.setItem });
  await assert.rejects(locked.get(ID), isUnreadable, "a platform error is not an empty store");
});

test("a reset repairs only an unreadable store, then an import works again", async () => {
  const backend = memory();
  const store = new KeyStore(backend);
  await store.set(ID, key);
  const backup = formatKeyFile(await store.list());
  await store.reset();
  assert.deepEqual(await store.get(ID), key, "a readable store keeps its keys");
  for (const name of backend.items.keys()) backend.items.set(name, "damaged");
  await store.reset();
  assert.equal((await store.list()).size, 0);
  await store.merge(parseKeyFile(backup));
  assert.deepEqual(await store.get(ID), key);
});

test("the key screen offers the reset only for an unreadable store and never calls it empty", () => {
  const dialog = readFileSync("components/KeyDialog.tsx", "utf8");
  assert.equal(dialog.match(/keyStore\.reset\(/g)?.length, 1);
  assert.match(dialog, /window\.confirm\(t\("keysResetConfirm"\)\)\) \{\s*await keyStore\.reset\(\)/);
  assert.match(dialog, /\{unreadable && \([\s\S]*?onClick=\{\(\) => void reset\(\)\}/);
  assert.match(dialog, /\{!unreadable && keys\.size === 0 && /);
  assert.match(dialog, /\{!unreadable && targetId !== null && !keys\.has\(targetId\) && !draft/);
});

test("the text for a target without a key asks for a check on the node before a forget", () => {
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    assert.match(messages.errNodeNoKey, /get gdfu\.key/, locale);
    assert.match(messages.keyForgetOffer, /get gdfu\.key/, locale);
    assert.match(messages.keyCableOnly, /ERR: cable only/, locale);
  }
});

test("a new key gives its command only after the backup is saved and the key is stored", async () => {
  const saved: { name: string; text: string }[] = [];
  const store = new KeyStore(memory());
  assert.equal(await confirmNewKey(store, ID, key, async () => false), false);
  assert.equal(await store.get(ID), null, "no backup: the key is not stored");
  await assert.rejects(confirmNewKey(store, ID, key, async () => Promise.reject(new Error("disk full"))));
  assert.equal(await store.get(ID), null);
  const done = await confirmNewKey(store, ID, key, async (name, text) => {
    assert.equal(await store.get(ID), null, "the backup comes first");
    saved.push({ name, text });
    return true;
  });
  assert.equal(done, true);
  assert.deepEqual(await store.get(ID), key);
  assert.equal(saved[0].name, "gdfu-key-01020304-106F7ACF.json");
  assert.deepEqual(parseKeyFile(saved[0].text), new Map([[ID, key]]));
  assert.equal(setKeyCommand(key), "set gdfu.key 000102030405060708090a0b0c0d0e0f");
});

test("the create key screen shows the fingerprint but no key and no mesh command", () => {
  const html = renderToStaticMarkup(React.createElement(NewKeyPanel, { targetId: ID, newKey: key, busy: false, onSave: () => undefined }));
  assert.match(html, /106F7ACF/);
  assert.doesNotMatch(html, /gdfu\.key/);
  assert.doesNotMatch(html, /000102030405/);
  // The command text comes only from a stored key, which confirmNewKey stores after the backup, or from
  // a replacement with a saved backup.
  const dialog = readFileSync("components/KeyDialog.tsx", "utf8");
  assert.equal(dialog.match(/setKeyCommand\(/g)?.length, 2);
  assert.match(dialog, /setKeyCommand\(storedKey\)/);
  assert.match(dialog, /draft\.replace && draft\.saved && \([^;]*?setKeyCommand\(draft\.key\)/s);
  assert.equal(dialog.match(/saved: true/g)?.length, 1);
  assert.match(dialog, /if \(await saveKeyBackup\(id, key, save\)\) \{\s*setDraft\(\{ id, key, replace, saved: true \}\)/);
});

test("keyStatus gives one status for each target", () => {
  const status = (caps: number, storedKey: Uint8Array | null, fp: Uint8Array | null = null, proxyAuth = true) =>
    keyStatus({ caps, storedKey, fingerprint: fp, proxyAuth });
  const otherFp = Uint8Array.of(9, 9, 9, 9);
  const match = Uint8Array.of(0x10, 0x6f, 0x7a, 0xcf);
  assert.equal(status(0, null), "none");
  assert.equal(status(1, null), "none");
  assert.equal(status(0, key), "none", "the app has a key, the node has none");
  assert.equal(status(2, null), "missing");
  assert.equal(status(3, key), "protected", "before the selection the fingerprint is not known");
  assert.equal(status(3, key, match), "protected");
  assert.equal(status(3, key, otherFp), "wrong");
  assert.equal(status(3, key, new Uint8Array(4)), "damaged", "a node with damaged key slots sends a zero fingerprint");
  assert.equal(status(0, key, null, false), null, "a released proxy does not say if the node has a key");
});

test("probeTargetAuth selects the target and ignores the data of another one", async () => {
  const auth = (id: number) =>
    new DataView(Uint8Array.from([0, 0, 0, id, 2, ...new Array(16).fill(9), 1, 2, 3, 4]).buffer);
  const values = [new DataView(new ArrayBuffer(25)), auth(8), auth(7)];
  const writes: number[][] = [];
  const ble = {
    writeCharacteristic: async (_: string, value: ArrayBuffer) => void writes.push([...new Uint8Array(value)]),
    readCharacteristic: async (uuid: string) => {
      assert.equal(uuid, GDFU_CHAR_UUIDS.targetAuth);
      return values.shift() ?? new DataView(new ArrayBuffer(25));
    },
  } as unknown as GdfuBle;
  assert.deepEqual((await probeTargetAuth(ble, 7, 3, 1))?.fingerprint, Uint8Array.of(1, 2, 3, 4));
  assert.deepEqual(writes, [[1, 0, 0, 0, 7]]);
  assert.equal(await probeTargetAuth(ble, 7, 2, 1), null);
});

test("Capacitor does not log plugin calls, which contain the key", () => {
  assert.equal(capacitorConfig.loggingBehavior, "none");
});
