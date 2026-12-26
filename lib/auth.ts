/**
 * Authenticated radio updates: AES-128, AES-CMAC and the sealed START and DATA payloads.
 * The contract is the specification in gdfu-bootloader#78. Plain TypeScript, because `crypto.subtle`
 * has no CMAC and needs a secure context, which the iOS web view does not guarantee.
 */

/** Plain image bytes in a full sealed DATA payload; with the tag it fills the 192-byte RF payload. */
export const SEALED_PLAIN_SIZE = 184;
export const TAG_SIZE = 8;
export const KEY_SIZE = 16;
export const NONCE_SIZE = 8;
/** START flags bit: activate a bootloader without the required markers. */
export const START_FORCE_BOOTLOADER = 0x01;

const PACKET_START = 2;
const PACKET_DATA = 4;

const xtime = (a: number): number => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;

/** AES S-box, computed from its definition: the inverse in GF(2^8), then the affine transform. */
const SBOX = ((): Uint8Array => {
  const box = new Uint8Array(256);
  let p = 1;
  let q = 1;
  do {
    p ^= xtime(p); // multiply by 3
    q ^= q << 1; // divide by 3
    q ^= q << 2;
    q ^= q << 4;
    q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    const rotl = (n: number): number => ((q << n) | (q >> (8 - n))) & 0xff;
    box[p] = q ^ rotl(1) ^ rotl(2) ^ rotl(3) ^ rotl(4) ^ 0x63;
  } while (p !== 1);
  box[0] = 0x63;
  return box;
})();

function expandKey(key: Uint8Array): Uint8Array {
  if (key.length !== KEY_SIZE) {
    throw new RangeError("AES-128 needs a 16-byte key");
  }
  const w = new Uint8Array(176);
  w.set(key);
  for (let i = 16, rcon = 1; i < 176; i += 4) {
    let t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];
    if (i % 16 === 0) {
      t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
      rcon = xtime(rcon);
    }
    for (let j = 0; j < 4; j += 1) {
      w[i + j] = w[i - 16 + j] ^ t[j];
    }
  }
  return w;
}

function encryptBlock(roundKeys: Uint8Array, block: Uint8Array): Uint8Array {
  let s = block.map((b, i) => b ^ roundKeys[i]);
  for (let round = 1; round <= 10; round += 1) {
    const n = new Uint8Array(16);
    for (let i = 0; i < 16; i += 1) {
      n[i] = SBOX[s[(i + 4 * (i % 4)) % 16]]; // SubBytes and ShiftRows
    }
    for (let c = 0; round < 10 && c < 16; c += 4) {
      const [a, b, d, e] = [n[c], n[c + 1], n[c + 2], n[c + 3]];
      const all = a ^ b ^ d ^ e;
      n[c] = a ^ all ^ xtime(a ^ b);
      n[c + 1] = b ^ all ^ xtime(b ^ d);
      n[c + 2] = d ^ all ^ xtime(d ^ e);
      n[c + 3] = e ^ all ^ xtime(e ^ a);
    }
    for (let i = 0; i < 16; i += 1) {
      n[i] ^= roundKeys[round * 16 + i];
    }
    s = n;
  }
  return s;
}

/** AES-128 encryption of one 16-byte block. */
export function aesEncryptBlock(key: Uint8Array, block: Uint8Array): Uint8Array {
  return encryptBlock(expandKey(key), block);
}

function concat(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const u32 = (value: number): number[] => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

/** AES-CMAC (RFC 4493). */
export function cmac(key: Uint8Array, message: Uint8Array): Uint8Array {
  const roundKeys = expandKey(key);
  const double = (block: Uint8Array): Uint8Array =>
    block.map((b, i) => (b << 1) ^ (i < 15 ? block[i + 1] >> 7 : block[0] & 0x80 ? 0x87 : 0));
  const k1 = double(encryptBlock(roundKeys, new Uint8Array(16)));
  const lastAt = Math.max(0, Math.ceil(message.length / 16) - 1) * 16;
  const last = new Uint8Array(16);
  last.set(message.subarray(lastAt));
  const whole = message.length - lastAt === 16;
  if (!whole) {
    last[message.length - lastAt] = 0x80;
  }
  const subkey = whole ? k1 : double(k1);
  let state: Uint8Array = new Uint8Array(16);
  for (let at = 0; at < lastAt; at += 16) {
    state = encryptBlock(roundKeys, state.map((b, i) => b ^ message[at + i]));
  }
  state = encryptBlock(roundKeys, state.map((b, i) => b ^ last[i] ^ subkey[i]));
  roundKeys.fill(0);
  return state;
}

/** Public 4-byte identifier of a device key. */
export function fingerprint(key: Uint8Array): Uint8Array {
  return cmac(key, Uint8Array.of(0x03)).slice(0, 4);
}

const all = (value: Uint8Array, byte: number): boolean => value.every((b) => b === byte);

/** The target rejects these keys: they look like an empty or a cleared key slot. */
export function isUsableKey(key: Uint8Array, fp: Uint8Array = fingerprint(key)): boolean {
  return ![key, fp].some((value) => all(value, 0x00) || all(value, 0xff));
}

/** New random device key. Never derive a key from a password: recorded traffic allows offline guessing. */
export function generateKey(
  random: (out: Uint8Array<ArrayBuffer>) => void = (out) => void crypto.getRandomValues(out),
): Uint8Array {
  const key = new Uint8Array(KEY_SIZE);
  do {
    random(key);
  } while (!isUsableKey(key));
  return key;
}

export interface SessionKeys {
  enc: Uint8Array;
  mac: Uint8Array;
}

export function deriveKeys(key: Uint8Array, challenge: Uint8Array, nonce: Uint8Array, targetId: number): SessionKeys {
  const context = concat(challenge, nonce, u32(targetId));
  return { enc: cmac(key, concat([0x01], context)), mac: cmac(key, concat([0x02], context)) };
}

/** First 8 bytes of CMAC(K_mac, type || offset || body). `offset` is the frame header offset. */
export function tag(mac: Uint8Array, type: number, offset: number, body: Uint8Array): Uint8Array {
  return cmac(mac, concat([type], u32(offset), body)).slice(0, TAG_SIZE);
}

/** 36-byte START payload. `nonce` MUST be the one `keys` were derived from, new for every START. */
export function sealStart(startPacket: Uint8Array, flags: number, nonce: Uint8Array, keys: SessionKeys): Uint8Array {
  const body = concat(startPacket, [flags, 0, 0, 0], nonce);
  return concat(body, tag(keys.mac, PACKET_START, 0, body));
}

function sealData(plain: Uint8Array, offset: number, keys: SessionKeys): Uint8Array {
  if (plain.length > SEALED_PLAIN_SIZE) {
    throw new RangeError("a DATA payload seals 184 bytes at most");
  }
  const roundKeys = expandKey(keys.enc);
  const out = new Uint8Array(plain.length + TAG_SIZE);
  const counter = new Uint8Array(16);
  counter.set(u32(offset));
  for (let at = 0; at < plain.length; at += 16) {
    counter[15] = at / 16;
    const stream = encryptBlock(roundKeys, counter);
    for (let i = 0; i < 16 && at + i < plain.length; i += 1) {
      out[at + i] = plain[at + i] ^ stream[i];
    }
  }
  roundKeys.fill(0);
  out.set(tag(keys.mac, PACKET_DATA, offset, out.subarray(0, plain.length)), plain.length);
  return out;
}

/**
 * Every sealed DATA payload of a session: the init packet, then the image in 184-byte parts, the last
 * one padded with 0xFF to a flash word. Offsets count sealed bytes. Call it one time for each nonce:
 * two plaintexts for the same offset and nonce would reveal both.
 */
export function sealImage(initPacket: Uint8Array, image: Uint8Array, keys: SessionKeys): Uint8Array[] {
  const chunks = [sealData(initPacket, 0, keys)];
  let offset = chunks[0].length;
  for (let at = 0; at < image.length; at += SEALED_PLAIN_SIZE) {
    const part = image.subarray(at, at + SEALED_PLAIN_SIZE);
    const chunk = sealData(concat(part, new Uint8Array(-part.length & 3).fill(0xff)), offset, keys);
    chunks.push(chunk);
    offset += chunk.length;
  }
  return chunks;
}

/** Confirmed plain image bytes for the progress bar, from the proxy's count of sealed bytes. */
export function plainProgress(confirmedSealedBytes: number, initPacketSize = 14): number {
  const sealed = Math.max(0, confirmedSealedBytes - initPacketSize - TAG_SIZE);
  const full = SEALED_PLAIN_SIZE + TAG_SIZE;
  return Math.floor(sealed / full) * SEALED_PLAIN_SIZE + Math.max(0, (sealed % full) - TAG_SIZE);
}
