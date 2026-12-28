/**
 * UI strings: en-GB (default) here, other locales in ./locales. Locale comes from the browser /
 * WebView languages; the static export renders en-GB, then switches after
 * hydration (useSyncExternalStore server snapshot) to avoid mismatches.
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { de } from "./locales/de";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { ko } from "./locales/ko";
import { ptBR } from "./locales/pt-BR";
import { ptPT } from "./locales/pt-PT";
import { zhHans } from "./locales/zh-Hans";

const enGB = {
  // page
  proxyDisconnected: "Proxy disconnected. Scan and reconnect to try again.",
  targetExpired: "Selected target expired; rediscover and select it again.",
  profileMismatch: "Target uses profile {target}; proxy is set to profile {proxy}.",
  bleSetupTitle: "Bluetooth setup required",
  bleSetupBody: "Allow Nearby devices permission to scan for and connect to the GFSK DFU proxy.",
  openSettings: "Open app settings",
  version: "Version {version}",
  about: "About",
  close: "Close",
  showTutorial: "Show tutorial",
  aboutBody: "Long-range firmware updates for nRF52840 devices over GFSK.",
  creditAuthor: "Author",
  specialThanks: "Special thanks to",
  appLicence: "Released under the MIT Licence.",
  openSourceLicences: "Open-source licences",
  // shared
  cancel: "Cancel",
  connecting: "Connecting…",
  connected: "Connected",
  disconnected: "Disconnected",
  signalWeak: "Weak signal",
  signalMedium: "Medium signal",
  signalStrong: "Strong signal",
  selectedItem: "Selected item",
  // DFU
  phaseIdle: "Idle",
  phaseSelecting: "Selecting target",
  phaseStarting: "Negotiating (flash erase)",
  phaseInit: "Sending init packet",
  phaseStreaming: "Transferring firmware",
  phaseFinishing: "Validating image",
  phaseSuccess: "Update complete",
  phaseVerifying: "Waiting for the target to reboot",
  phaseUnverified: "Update accepted, reboot not confirmed",
  phaseWaiting: "Waiting for the target",
  phaseFailed: "Failed",
  phaseCancelled: "Cancelled",
  updateTitle: "Update",
  updateHelp: "Send the firmware to the device over the air.",
  startUpdate: "Start update",
  retryUpdate: "Try again",
  flashAnother: "Flash another target",
  cancelUpdate: "Cancel update",
  targetLabel: "Target",
  dfuBytes: "{confirmed} of {total} sent",
  remaining: "{time} left",
  tookTime: "Took {time}.",
  keepNear: "Keep the phone near the proxy until the update finishes.",
  dfuValidating: "All firmware sent. Waiting for the device to validate the image and restart; this can take up to 40 seconds.",
  dfuWaiting: "The target must finish its previous session before the update can start again. This takes up to about 35 seconds.",
  dfuStarting: "The proxy repeats the start command until the target answers. On a weak radio link this takes up to about 2 minutes.",
  dfuRetrying: "The target does not answer. The proxy keeps trying for up to 30 seconds.",
  dfuCancelled: "Update cancelled. The device keeps its current firmware.",
  dfuCancelledErased: "Update cancelled. The target's firmware may be erased. The target stays in bootloader mode, so you must flash firmware before you can use it again.",
  dfuErased: "The target's firmware may be erased. The target stays in bootloader mode, so you must flash firmware before you can use it again.",
  dfuSuccess: "Firmware flashed and verified. The target has rebooted into the new application.",
  dfuSuccessBootloader: "Bootloader installed and verified. This update erased the firmware, so you must now reflash the firmware. The target stays in bootloader mode and is listed as a target again.",
  dfuSuccessBootloaderNoRadio: "Bootloader installed; the image passed validation on the target. This bootloader has no radio DFU, so the target cannot be verified or updated over radio again. Reflash the firmware over USB or SWD.",
  dfuUnverifiedBootloader: "Bootloader installed; the image passed validation on the target, but the app could not confirm its reboot over radio. This update erased the firmware, so you must now reflash the firmware over USB or SWD.",
  dfuUnverifiedFinish: "The target received all the data but did not confirm the update, which may be complete. Check the version on the node, and repeat the update if it is not the new one.",
  // firmware
  firmwareTitle: "Firmware",
  firmwareHelp: "Download or import a firmware ZIP.",
  firmwareSelected: "Selected {name}",
  notSaved: "not saved",
  originImport: "Imported file",
  originProxy: "Copied from proxy",
  downloadFirmware: "Download",
  refresh: "Refresh",
  stableRelease: "{tag} (stable)",
  source: "Source",
  sourceLusofw: "LusoFW (meshcore.pt)",
  sourceGdfu: "GDFU Bootloader",
  sourceCommunity: "MeshCore (meshcore.io)",
  sourceZephcore: "ZephCore",
  sourceMeshtastic: "Meshtastic (meshtastic.org)",
  listReleases: "List releases",
  importFile: "Import ZIP",
  release: "Release",
  asset: "Board",
  download: "Download",
  downloadingFirmware: "Downloading firmware",
  fetchingReleases: "Fetching releases…",
  validating: "Validating {name}…",
  saveOffline: "Save on this device",
  offlineLibrary: "Saved on this device",
  deleteItem: "Delete {name}",
  // proxy
  proxyTitle: "Proxy",
  proxyHelp: "Connect to proxy and choose radio profile.",
  proxyFirmware: "Firmware {version}",
  webBleUnavailable: "Web Bluetooth is unavailable in this browser.",
  bleUnavailable: "Bluetooth Low Energy is unavailable on this device.",
  scanning: "Scanning…",
  scanProxies: "Scan proxies",
  connectProxy: "Connect proxy",
  disconnect: "Disconnect",
  radioInfo: "Frequency {freq} MHz · BW {bw} kHz",
  profile: "Profile",
  profileN: "Profile {n}",
  txPower: "TX power",
  proxyStorage: "Proxy storage",
  storageBytes: "{used} of {total} used",
  manageStorage: "Manage storage",
  returnToFirmware: "Return to firmware",
  returnToFirmwareHelp: "Leave the Companion Bootloader and start this radio's firmware. The connection closes.",
  returnToFirmwareNotLeft: "The Companion Bootloader did not restart. It may be too old for this command, or busy with an update. Reset the board instead.",
  // targets
  targetsTitle: "Targets",
  targetsHelp: "Pick the device to update.",
  discoverTargets: "Discover targets",
  listening: "Listening for bootloader beacons…",
  targetSelected: "Selected {id}",
  scanAgain: "Scan again",
  connectProxyFirst: "Connect the proxy first to find targets.",
  noTargets: "No targets found. Check the device is in bootloader mode on the same profile as the proxy, then scan again.",
  // storage manager
  // device keys
  keysTitle: "Device keys",
  keysHelp: "A device key protects a target. The target then accepts radio updates only from an app that holds the same key.",
  keysBrowserWarning: "This browser stores the keys without protection. Anyone with access to this browser profile can read them.",
  keyStatusNone: "No key",
  keyStatusProtected: "Protected",
  keyStatusMissing: "Key missing",
  keyStatusWrong: "Wrong key",
  keyStatusDamaged: "Key storage damaged",
  keyCreate: "Create key for {id}",
  keyMissingHelp: "{id} is protected, but this app does not have its key. Import the key backup. If the key is lost and the target's firmware still runs, create a new key and set it over the mesh.",
  keyFingerprint: "Fingerprint {fp}",
  keyBackupHelp: "Save the backup file first. The command for the node appears afterwards. Keep the file in a safe place: if the key is lost and the node has no working firmware, only physical access can recover it.",
  keySaveBackup: "Save backup",
  keyBackupConfirm: "Check that the file {name} is in the location you chose. Is the backup saved?",
  keyCommandSetHelp: "Update the proxy before you set a key on your first node. Log in to {id} as administrator in your mesh app and send this command. Compare the fingerprint in the reply with {fp}. Then clear the command from the history of the mesh app, because it contains the key.",
  keyCommandRemoveHelp: "Log in to {id} as administrator in your mesh app and send this command. Then start its bootloader and discover targets again. When the target no longer announces a key, you can forget the key in this app.",
  keyCableHelp: "If you have the node at hand, send the same command over its serial console (USB or UART) instead. This is the recommended way. After that, nobody can change or remove the key over the mesh.",
  keyCableOnly: "If the node answers \"ERR: cable only\", its key was set over a cable. Send the command over the node's serial console.",
  keyCopy: "Copy command",
  keyCopied: "Copied",
  keyShowCommand: "Show command",
  keyReplace: "Replace key",
  keyReplaceHelp: "This app keeps the old key until you confirm the new one. Confirm only when the reply from the node shows {fp}. If you close this screen first, import the new backup file after the node accepts the key.",
  keyReplaceConfirm: "The node replied {fp}",
  keyRemoveProtection: "Remove protection",
  keyForget: "Forget key",
  keyForgetConfirm: "Forget the key for {id}? If the node still uses this key and you have no backup, you cannot update it over radio again until you set a new key.",
  keyForgetOffer: "This app has a key for {id}, but the target announces no key, so updates are blocked. Check the node with \"get gdfu.key\" first. Forget the key only if you removed it from the node yourself.",
  keysImport: "Import keys",
  keysExport: "Export keys",
  keysImported: "Keys imported: {count}",
  keysReplaceConfirm: "The file has a different key for {ids}. Replace the stored keys?",
  keysReset: "Reset key store",
  keysResetConfirm: "Reset the key store? The keys stored in this app are lost. Import your key backup afterwards and before the next update, because the app no longer knows which targets have a key. If you have not done so yet, first close the app and open it again.",
  keysStored: "Stored keys",
  keysNone: "No keys are stored in this app.",
  proxyNotConnected: "Proxy not connected",
  readingStorage: "Reading storage",
  uploading: "Uploading {name}",
  conflictError: "{offlineName} shares the proxy name {name} with another phone file; rename or delete one first",
  downloadFirst: "Download this file to phone storage before uploading it to the proxy",
  phoneCopyGone: "This phone copy is no longer available",
  cannotUpload: "Cannot upload {name}: {reason}",
  uploaded: "Uploaded {name}",
  downloading: "Downloading {name}",
  savedToPhone: "Saved {name} to phone storage",
  confirmRemove: "Remove {name} from proxy storage?",
  confirmBootloaderDowngrade: "This package replaces the GDFU bootloader with one that has no radio DFU, for example OTAFIX. After the update you can only update the target over BLE, USB or SWD. Continue?",
  confirmBoardMismatch: "This package is built for {expected}, but the selected target reports {actual}. Flashing it can leave the device unusable until it is reflashed over USB or SWD. Continue anyway?",
  confirmBandMismatch: "This bootloader is built for {expected}, but the target runs on {actual}. After the update the target is only reachable on {expected}. Continue anyway?",
  confirmForceOldTarget: "A target with an old bootloader can refuse this update after its firmware is erased. You must then flash it again.",
  removing: "Removing {name}",
  back: "Back",
  proxySpace: "Proxy space",
  proxySpaceHelp: "Review available proxy storage before transfer.",
  storageSummary: "{used} used of {total} · {free} free · {files}",
  filesOne: "{count} file",
  filesOther: "{count} files",
  firmwareFiles: "Firmware files",
  firmwareFilesHelp: "Transfer validated firmware between phone and proxy.",
  noFiles: "No firmware files. Save one offline on the main page, or download one from the proxy.",
  removeFromProxy: "Remove {name} from proxy",
  uploadConflict: "{name} cannot be uploaded: its proxy name conflicts with another phone file",
  uploadToProxy: "Upload {name} to proxy",
  downloadToPhone: "Download {name} to phone storage",
  conflictSecondary: "{size} · same proxy name as another phone file ({name}); rename or delete one to upload",
  onPhoneTag: "Phone",
  onProxyTag: "Proxy",
  // tutorial
  tutorialSkip: "Skip",
  tutorialNext: "Next",
  tutorialDone: "Get started",
  tutorialOverviewTitle: "How it works",
  tutorialOverviewBody:
    "This app talks to an ESP32 proxy (such as a Heltec V3) over Bluetooth. The proxy relays the firmware over a long-range GFSK radio link to an nRF52 repeater (such as a SenseCAP Solar P1) running the GDFU bootloader. Set up both once, as shown next.",
  tutorialFlashProxyTitle: "Flash the proxy",
  tutorialFlashProxyBody:
    "1. Download the proxy firmware for your board (the …-merged.bin file).\n2. On a computer, open the meshcore.pt web flasher in Chrome or Edge.\n3. Pick Custom firmware, choose ESP32 (.bin) and select the file.\n4. Connect the board by USB, then Continue to install and pick its serial port.",
  tutorialFlashBootloaderTitle: "Install the repeater bootloader",
  tutorialFlashBootloaderBody:
    "Over radio: in the GDFU Bootloader source choose the _s140 package for your board and band and flash it like a firmware. It erases the firmware, which you reflash afterwards.\nOver USB, keeping the firmware: download the …_nosd.zip package, connect the repeater by USB, double-press reset and flash the .zip with a serial DFU tool (meshcore.pt bootloader flasher or adafruit-nrfutil). The update-…_nosd.uf2 file also works via the USB drive, but erases the firmware.",
  tutorialDownloadProxy: "Proxy firmware",
  tutorialDownloadBootloader: "Bootloader",
  tutorialWebFlasher: "Web flasher",
  tutorialBootloaderFlasher: "Bootloader flasher",
  tutorialProxyTitle: "Connect to the BLE proxy",
  tutorialProxyBody:
    "Power on the ESP32 proxy and tap Scan proxies. Pick your proxy from the list, then choose the radio profile and TX power; changes apply straight away.",
  tutorialTargetTitle: "Select a target",
  tutorialTargetBody:
    "Put the nRF52 device in bootloader mode and tap Discover targets. Pick your target from the list; the signal bars show link quality. The target must use the same profile as the proxy.",
  tutorialFirmwareTitle: "Download the firmware",
  tutorialFirmwareBody:
    "Choose a source and tap List releases, then pick a release and your board and tap Download; downloads are saved on this device for use without internet. You can also tap Import ZIP to use a file you already have.",
  tutorialUpdateTitle: "Start the update",
  tutorialUpdateBody:
    "Check that proxy, target and firmware are all ticked and tap Start update. Keep the phone near the proxy until it finishes; the target reboots into the new firmware on its own.",
  // errors raised in lib/ (AppError keys)
  errUnknown: "Unknown error {code}",
  errFileUnknown: "Proxy file error {code}",
  dfuErr0: "no error",
  dfuErr1: "unsupported protocol version",
  dfuErr2: "profile mismatch or invalid configuration",
  dfuErr3: "wrong or missing target",
  dfuErr4: "wrong or expired session",
  dfuErr5: "malformed frame or CRC mismatch",
  dfuErr6: "sequence or offset mismatch",
  dfuErr7: "retry budget exhausted or timeout",
  dfuErr8: "image metadata, board or range invalid; over radio send an application package or an _s140 SoftDevice package, bootloader-only (_nosd) packages are USB only",
  dfuErr8SoftDevice: "the target refused the SoftDevice package (_s140); its bootloader is probably older than 2026.11.3 and cannot be updated over radio. Update it over USB with the _nosd package, then flash the firmware again",
  dfuErr9: "image hash/CRC invalid",
  dfuErr10: "image metadata or board mismatch",
  dfuErr11: "flash failure",
  dfuErr12: "cancelled",
  dfuErr13: "radio transport failure",
  dfuErr14: "target busy with previous session; retry in ~30 s",
  dfuErr15: "bootloader is not a GFSK build for this board and band; the target refused it. Pick the package for the target's board and band, or flash the bootloader over USB or SWD",
  dfuErr16: "the target requires a device key, or it refused the key of this app",
  fileErr1: "invalid file command",
  fileErr2: "proxy busy (DFU or another transfer in progress)",
  fileErr3: "invalid file name",
  fileErr4: "not enough free space on the proxy",
  fileErr5: "a file with that name already exists",
  fileErr6: "file not found on the proxy",
  fileErr7: "proxy storage I/O error",
  fileErr8: "upload chunk out of order",
  fileErr9: "uploaded file failed its CRC check",
  fileErr10: "upload incomplete",
  fileErr11: "no upload in progress",
  fileErr12: "uploaded file is not a supported GFSK firmware package",
  errProxyNotIdle: "proxy did not return to IDLE after ABORT",
  errProxyUnreachable: "proxy unreachable during ABORT",
  errTargetGone: "target {id} is no longer beaconing; rediscover targets",
  errTargetNotSelectable: "target {id} not selectable",
  errKeyMissing: "Key missing: target {id} is protected and this app does not have its key. Import the key backup under Device keys, then try again.",
  errNodeNoKey: "Target {id} announces no key, but this app has a key for it. The app did not send the firmware. Someone can forge this announcement, so first check the node with \"get gdfu.key\". Forget the key in this app only if you removed it from the node yourself.",
  errProxyNoAuth: "This app has a key for target {id}, but the proxy does not support authenticated updates. Update the proxy firmware, then try again.",
  errWrongKey: "Wrong key: target {id} uses the key with fingerprint {actual}, but this app has {expected}. The app did not send the firmware.",
  errNodeKeyDamaged: "The key storage on target {id} is damaged, so the target refuses all radio updates. Another key backup does not help. Set the key on the node again with the command under Device keys.",
  errTargetAuth: "the proxy did not give the authentication data of target {id}; try again",
  errStartFailed: "START failed: {reason}",
  errStartTimeout: "target did not enter STREAMING (flash erase timeout)",
  errInitRejected: "INIT rejected: {reason}",
  errInitNoAck: "INIT not acknowledged",
  errStalled: "RF transfer stalled at {sent}/{total} bytes",
  errTarget: "target error: {reason}",
  errPostvalidation: "postvalidation failed: {reason}",
  errFinishNoAck: "FINISH not acknowledged (postvalidation timeout)",
  errBootFallback: "target fell back into its bootloader: the new image did not start",
  errBootloaderNotBack: "bootloader update not confirmed: the target did not come back in its new bootloader",
  errBootloaderBoardMismatch: "the target came back with board {actual} instead of {expected}: the wrong bootloader is running",
  verifyBootUnconfirmed: "No beacon heard. A forced bootloader may announce itself on another board or band",
  verifyFlashOk: "Image written and validated on the target",
  verifyBootOk: "Target rebooted into the new firmware",
  verifyBootBootloaderOk: "Target is running the new bootloader",
  verifyBootNoBeacon: "No beacon returned, as expected for a bootloader with no radio DFU",
  verifyBootPending: "Waiting for the target to reboot…",
  verifyBootFailed: "Target did not come back as expected: {reason}",
  errZipDuplicate: "duplicate zip entry {name}",
  errZipTruncated: "truncated zip entry",
  errZipDeflated: "zip entry {name} must be stored, not deflated",
  errZipMethod: "unsupported zip method {method} in {name}",
  errNotZip: "not a zip file",
  errPackageEntries: "package must contain exactly manifest.json and the .dat and .bin files it names",
  errManifestJson: "manifest.json is not valid JSON",
  errManifestInit: "manifest.json lacks application init packet data",
  errCrcMismatch: "image CRC16 mismatch: manifest {expected}, computed {actual}",
  errBootloaderOnlyUsb: "This bootloader-only package (_nosd) can only be flashed over USB serial DFU, where it keeps the firmware. Over radio, use the _s140 package for this board and band; it erases the firmware.",
  errProxyCannotForce: "This proxy cannot force a bootloader update, or the app could not read its version. Update the ESP32 proxy to 2026.12.1 or later, or the Companion Bootloader to 2026.12.4 or later. If the proxy is already up to date, reconnect and try again.",
  errDeviceType: "unsupported device type {value} (supported: {supported})",
  errDeviceRevision: "unsupported device revision {value} (supported: {supported})",
  errFirmwareEmpty: "the firmware image (.bin) is empty",
  errRateLimit: "GitHub API rate limit reached; retry later",
  errReleasesHttp: "GitHub releases fetch failed: HTTP {status}",
  errDownloadBinary: "download failed: native response was not binary data",
  errDownloadHttp: "download failed: HTTP {status}",
  errDbOpen: "IndexedDB open failed",
  errDbWrite: "IndexedDB write failed",
  errDbRead: "IndexedDB read failed",
  errDbDelete: "IndexedDB delete failed",
  errBadFileName: "name must be 1-59 letters, digits, . _ - and end in .zip",
  errReplaceNoRoom: "not enough free space to replace it; delete the old copy first",
  errNeedsSpace: "needs {needed} B, {free} B free",
  errMalformedStatus: "proxy returned a malformed file status",
  errNoFileStorage: "this proxy firmware has no file storage; update the proxy",
  errMalformedStorage: "proxy returned malformed storage info",
  errUploadCancelled: "upload cancelled",
  errDownloadCancelled: "download cancelled",
  errShortBlock: "proxy returned a short file block",
  errNoCharacteristic: "characteristic {uuid} not available; connect first",
  errSelectProxyFirst: "select a discovered proxy before connecting",
  errNotConnected: "not connected",
  errNativeScan: "native proxy scanning is unavailable in this browser",
  errKeysUnreadable: "The app cannot read its stored device keys, so it blocks all updates. Close the app and open it again. If that does not help, reset the key store under Device keys. ({reason})",
  errKeyFile: "the keys cannot be read: this is not a valid GDFU key file",
  errNoFileSave: "this device cannot save the backup file from the app",
  errNativeSelect: "native proxy selection is unavailable in this browser",
};

export type MessageKey = keyof typeof enGB;

export const MESSAGES = {
  "en-GB": enGB,
  "pt-PT": ptPT,
  "pt-BR": ptBR,
  "zh-Hans": zhHans,
  fr,
  de,
  ko,
  es,
} satisfies Record<
  string,
  Record<MessageKey, string>
>;
export type Locale = keyof typeof MESSAGES;
export type Translate = (key: MessageKey, params?: Params) => string;

/** First supported language wins (pt-BR vs pt-PT by region, any zh as Simplified); else en-GB. */
export function pickLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const [base, region] = language.toLowerCase().split("-");
    if (base === "pt") return region === "br" ? "pt-BR" : "pt-PT";
    if (base === "en") return "en-GB";
    if (base === "zh") return "zh-Hans";
    if (base in MESSAGES) return base as Locale;
  }
  return "en-GB";
}

/** Param values may be nested messages (e.g. an error code's reason), translated recursively. */
export type Params = Record<string, string | number | Message>;
export type Message = { key: MessageKey; params?: Params };

export function translate(locale: Locale, key: MessageKey, params: Params = {}): string {
  return MESSAGES[locale][key].replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    if (value === undefined) return match;
    return typeof value === "object" ? translate(locale, value.key, value.params) : String(value);
  });
}

/** Error with a message key; .message stays en-GB for logs, UI translates via useErrorText. */
export class AppError extends Error {
  constructor(
    readonly key: MessageKey,
    readonly params?: Params,
  ) {
    super(translate("en-GB", key, params));
  }
}

const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener("languagechange", onChange);
  return () => window.removeEventListener("languagechange", onChange);
};
const browserLocale = (): Locale =>
  pickLocale(navigator.languages?.length ? navigator.languages : [navigator.language]);
const serverLocale = (): Locale => "en-GB";

export const useLocale = (): Locale => useSyncExternalStore(subscribe, browserLocale, serverLocale);

export function useT(): Translate {
  const locale = useLocale();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return useCallback<Translate>((key, params) => translate(locale, key, params), [locale]);
}

/** Translated text for anything caught: AppError by key, other errors (platform/native) as-is. */
export function useErrorText(): (error: unknown) => string {
  const t = useT();
  return useCallback(
    (error: unknown) =>
      error instanceof AppError ? t(error.key, error.params) : error instanceof Error ? error.message : String(error),
    [t],
  );
}
