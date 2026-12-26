import assert from "node:assert/strict";
import test from "node:test";
import {
  aesEncryptBlock,
  cmac,
  deriveKeys,
  fingerprint,
  generateKey,
  isUsableKey,
  plainProgress,
  sealImage,
  sealStart,
  tag,
} from "./auth";
import { encodeStartPayload } from "./dfu";

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
const hex = (value: Uint8Array): string => Buffer.from(value).toString("hex").toUpperCase();
const range = (first: number, count: number): Uint8Array => Uint8Array.from({ length: count }, (_, i) => first + i);

// Values of the "Test vectors" section in gdfu-bootloader#78. The `auth` section of
// tests/test-vectors.json replaces this object when the bootloader file is merged.
const vector = {
  key: range(0x00, 16),
  challenge: range(0x10, 16),
  nonce: bytes("0102030405060708"),
  targetId: 0x01020304,
  fingerprint: "106F7ACF",
  kEnc: "B39033EE817B4D902430930CA518D7B3",
  kMac: "F5E538254212DD2DCDFC5767DC6BB7E5",
  start: "0400000000000000000000000010000000000000010203040506070871F17A9E2B3BC53C",
  dataInit: "1DFBC20F894E6D7617601A7AA452AAD59B53F2B956E0",
  dataImage: "0F51D1071BAACC4359AF50CE456B187B611D2BBFD5DC12AACEEB339C",
};
const keys = () => deriveKeys(vector.key, vector.challenge, vector.nonce, vector.targetId);

test("AES-128 and AES-CMAC match the RFC 4493 examples", () => {
  const key = bytes("2b7e151628aed2a6abf7158809cf4f3c");
  assert.equal(hex(aesEncryptBlock(key, new Uint8Array(16))), "7DF76B0C1AB899B33E42F047B91B546F");
  const message = bytes(
    "6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51" +
      "30c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710",
  );
  assert.equal(hex(cmac(key, message.subarray(0, 0))), "BB1D6929E95937287FA37D129B756746");
  assert.equal(hex(cmac(key, message.subarray(0, 16))), "070A16B46B4D4144F79BDD9DD04A287C");
  assert.equal(hex(cmac(key, message.subarray(0, 40))), "DFA66747DE9AE63030CA32611497C827");
  assert.equal(hex(cmac(key, message)), "51F0BEBF7E3B9D92FC49741779363CFE");
});

test("fingerprint and session keys match the specification", () => {
  assert.equal(hex(fingerprint(vector.key)), vector.fingerprint);
  assert.equal(hex(keys().enc), vector.kEnc);
  assert.equal(hex(keys().mac), vector.kMac);
});

test("sealStart gives the 36-byte START payload", () => {
  const sealed = sealStart(new Uint8Array(encodeStartPayload(4096)), 0, vector.nonce, keys());
  assert.equal(hex(sealed), vector.start);
  const forced = sealStart(new Uint8Array(encodeStartPayload(4096)), 1, vector.nonce, keys());
  assert.equal(forced[16], 1);
  assert.notEqual(hex(forced.subarray(28)), hex(sealed.subarray(28)), "the tag covers the flags");
});

test("sealImage gives the DATA payloads of the specification", () => {
  const chunks = sealImage(range(0xa0, 14), range(0xc0, 20), keys());
  assert.deepEqual(chunks.map(hex), [vector.dataInit, vector.dataImage]);
});

test("sealImage pads the tail, splits at 184 bytes and counts offsets in sealed bytes", () => {
  const chunks = sealImage(range(0, 14), new Uint8Array(184 * 2 + 1), keys());
  assert.deepEqual(chunks.map((chunk) => chunk.length), [22, 192, 192, 12]);
  let offset = 0;
  for (const chunk of chunks) {
    const body = chunk.subarray(0, -8);
    assert.equal(hex(chunk.subarray(-8)), hex(tag(keys().mac, 4, offset, body)), `offset ${offset}`);
    offset += chunk.length;
  }
  // The padded tail is the same as an image that already ends in 0xFF.
  const padded = new Uint8Array(184 * 2 + 4);
  padded.fill(0xff, 184 * 2 + 1);
  assert.deepEqual(sealImage(range(0, 14), padded, keys()).map(hex), chunks.map(hex));
});

test("generateKey tries again for a forbidden key", () => {
  const draws = [new Uint8Array(16), new Uint8Array(16).fill(0xff), vector.key];
  const key = generateKey((out) => void out.set(draws.shift()!));
  assert.equal(hex(key), hex(vector.key));
  assert.equal(draws.length, 0);
  assert.equal(isUsableKey(new Uint8Array(16)), false);
  assert.equal(isUsableKey(new Uint8Array(16).fill(0xff)), false);
  assert.equal(isUsableKey(vector.key, new Uint8Array(4)), false, "fingerprint 00000000");
  assert.equal(isUsableKey(vector.key, new Uint8Array(4).fill(0xff)), false, "fingerprint FFFFFFFF");
  assert.equal(isUsableKey(vector.key), true);
  assert.notEqual(hex(generateKey()), hex(generateKey()));
});

test("plainProgress converts confirmed sealed bytes at each chunk boundary", () => {
  const image = new Uint8Array(184 * 3 + 20);
  const chunks = sealImage(range(0, 14), image, keys());
  let sealed = 0;
  let plain = 0;
  assert.equal(plainProgress(0), 0);
  chunks.forEach((chunk, i) => {
    sealed += chunk.length;
    plain += i === 0 ? 0 : chunk.length - 8;
    assert.equal(plainProgress(sealed), plain, `after chunk ${i}`);
  });
  assert.equal(plain, image.length);
  assert.equal(plainProgress(22 + 4), 0, "a tag alone is not image data");
});

test("sealImage refuses an init packet longer than one DATA payload", () => {
  assert.equal(sealImage(new Uint8Array(184), new Uint8Array(4), keys())[0].length, 192);
  assert.throws(() => sealImage(new Uint8Array(185), new Uint8Array(4), keys()), RangeError);
});
