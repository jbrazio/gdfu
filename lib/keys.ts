/**
 * Device keys for authenticated radio updates, by target ID. One item holds all keys in the backup file
 * format. Android keeps it encrypted with a key in the Android Keystore, iOS in the Keychain, and a
 * browser in localStorage, which any person with access to the browser profile can read.
 */

import { KeychainAccess, SecureStorage } from "@aparajita/capacitor-secure-storage";
import { AppError } from "@/lib/i18n";
import { fingerprint, isUsableKey } from "./auth";
import { CAP_AUTH } from "./bluetooth";

export type KeyMap = Map<number, Uint8Array>;

export interface KeyBackend {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
}

const ITEM = "gdfu.keys";

export const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const idHex = (targetId: number): string => targetId.toString(16).padStart(8, "0");
export const hexId = (targetId: number): string => `0x${idHex(targetId)}`;

/** Fingerprint in the form of the node's reply to `set gdfu.key`. */
export const fingerprintText = (key: Uint8Array): string => toHex(fingerprint(key)).toUpperCase();

export function formatKeyFile(keys: KeyMap): string {
  const entries = [...keys].map(([id, key]) => [idHex(id), toHex(key)]);
  return JSON.stringify({ type: "gdfu-keys", version: 1, keys: Object.fromEntries(entries) }, null, 2);
}

/** Reads a backup file. One bad entry refuses the full file, so an import never drops a key silently. */
export function parseKeyFile(text: string): KeyMap {
  let file: { type?: unknown; version?: unknown; keys?: unknown } | null = null;
  try {
    file = JSON.parse(text);
  } catch {
    // Handled below with all other bad files.
  }
  if (file?.type !== "gdfu-keys" || file.version !== 1 || typeof file.keys !== "object" || !file.keys) {
    throw new AppError("errKeyFile");
  }
  const keys: KeyMap = new Map();
  for (const [id, hex] of Object.entries(file.keys)) {
    if (!/^[0-9a-f]{8}$/i.test(id) || typeof hex !== "string" || !/^[0-9a-f]{32}$/i.test(hex)) {
      throw new AppError("errKeyFile");
    }
    const key = Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16));
    if (!isUsableKey(key)) {
      throw new AppError("errKeyFile");
    }
    keys.set(parseInt(id, 16), key);
  }
  return keys;
}

/** Every method throws when the stored keys cannot be read: "unreadable" must never look like "no key". */
export class KeyStore {
  constructor(private readonly backend: KeyBackend) {}

  async list(): Promise<KeyMap> {
    const text = await this.backend.getItem(ITEM);
    return text === null ? new Map() : parseKeyFile(text);
  }

  async get(targetId: number): Promise<Uint8Array | null> {
    return (await this.list()).get(targetId) ?? null;
  }

  async set(targetId: number, key: Uint8Array): Promise<void> {
    await this.merge(new Map([[targetId, key]]));
  }

  /** Adds the keys of an import; a key for the same target is replaced. */
  async merge(keys: KeyMap): Promise<void> {
    await this.save(new Map([...(await this.list()), ...keys]));
  }

  async remove(targetId: number): Promise<void> {
    const keys = await this.list();
    keys.delete(targetId);
    await this.save(keys);
  }

  private async save(keys: KeyMap): Promise<void> {
    await this.backend.setItem(ITEM, formatKeyFile(keys));
  }
}

export const keyStore = new KeyStore({
  getItem: (name) => SecureStorage.getItem(name),
  setItem: async (name, value) => {
    // iOS: do not put the keys in a device backup that another device can restore.
    await SecureStorage.setDefaultKeychainAccess(KeychainAccess.whenUnlockedThisDeviceOnly);
    await SecureStorage.setItem(name, value);
  },
});

/**
 * Saves the backup of a new key, then stores the key. False when the user did not save the backup; the
 * key is then not stored. The mesh command is shown only for a stored key.
 */
export async function confirmNewKey(
  store: KeyStore,
  targetId: number,
  key: Uint8Array,
  save: (name: string, text: string) => Promise<boolean>,
): Promise<boolean> {
  if (!(await save(`gdfu-key-${idHex(targetId)}.json`, formatKeyFile(new Map([[targetId, key]]))))) {
    return false;
  }
  await store.set(targetId, key);
  return true;
}

export const setKeyCommand = (key: Uint8Array): string => `set gdfu.key ${toHex(key)}`;
export const REMOVE_KEY_COMMAND = "set gdfu.key none";

export type KeyStatus = "none" | "protected" | "missing" | "wrong";

/**
 * Key status of a target. `fingerprint` is null until the target is selected. Null result: the app has
 * a key, but a released proxy does not say if the node has one.
 */
export function keyStatus({
  caps,
  storedKey,
  fingerprint: announced,
  proxyAuth,
}: {
  caps: number;
  storedKey: Uint8Array | null;
  fingerprint: Uint8Array | null;
  proxyAuth: boolean;
}): KeyStatus | null {
  if (storedKey && !proxyAuth) {
    return null;
  }
  if ((caps & CAP_AUTH) === 0) {
    return "none";
  }
  if (!storedKey) {
    return "missing";
  }
  return announced && toHex(announced) !== toHex(fingerprint(storedKey)) ? "wrong" : "protected";
}
