# Shared codec vectors

`test-vectors.json` is a copy of `tests/test-vectors.json` from
[jbrazio/gdfu-bootloader](https://github.com/jbrazio/gdfu-bootloader), last updated
in commit `f0a27940c26cdfb85e12e90bbd9a747f7a8573b6`. The proxy keeps the same file
in [jbrazio/gdfu-proxy](https://github.com/jbrazio/gdfu-proxy).

If `test-vectors.json` changes, open an issue in both `jbrazio/gdfu-bootloader`
and `jbrazio/gdfu-proxy` to synchronise their copies. Preserve the shared schema
and frame names so each component can run the same cases.

`lib/codec.test.ts` reads every frame, checks decoded fields and byte-for-byte
round trips for valid frames, and checks rejection reasons for invalid frames.
The test codec accepts the fast-link `MORE` flag, bit `0x01`, and rejects all
other flag bits. This codec is a wire-format reference used only by tests. The
app transfers firmware over BLE; the proxy encodes the RF frames.

Run the codec checks with `npx tsx lib/codec.test.ts`, or run `npm test` for the
full test suite.
