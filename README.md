# GDFU Application

GDFU lets you update a supported radio without connecting that radio to your phone or computer by USB. The app sends the firmware through a nearby device called a **proxy**. The proxy sends it over a radio link to the device you want to update.

This guide calls the device that receives the update the **target**. Firmware is the software that runs on a radio. A bootloader is a small program that starts before the firmware and can install an update. DFU means Device Firmware Update.

**Choose one way to connect the app to the radio link:**

- **A. Use a standalone proxy.** Set up a separate ESP32 radio board with GDFU Proxy firmware.
- **B. Use your personal radio.** Install the special GDFU Companion Bootloader on a supported personal radio. That radio acts as the proxy when you start it in companion DFU mode.

With either option, the target needs the GDFU target bootloader. Installing a bootloader only on the proxy does not prepare the target for updates.

## Supported and tested firmware

GDFU supports firmware updates for the following projects on compatible target hardware:

| Firmware family | Supported and tested firmware |
| --- | --- |
| MeshCore | [LusoFW](https://github.com/Meshcore-Portugal/lusofw) |
| MeshCore | [Official MeshCore from meshcore.io](https://meshcore.io/) |
| MeshCore | [ZephCore](https://github.com/liquidraver/ZephCore) |
| Meshtastic | [Meshtastic](https://meshtastic.org/) |

> **Minimum firmware versions:** The firmware on the target must support GDFU so that the `start ota` command can start radio DFU mode remotely. Use these versions or later on nRF52 repeaters:
>
> - **LusoFW:** v2026.11.1-rc2. This is a pre-release. The stable release v2026.9.2 does not support GDFU.
> - **Official MeshCore from meshcore.io:** the first release after v1.19.0. Support is in the `dev` branch, but v1.19.0 does not include it.
> - **ZephCore:** 1.19.0-zephcore.

The app has a firmware library for these sources. Select a package for the target's exact board and intended role. Support for a firmware family does not mean that every board or release has been tested. GDFU radio updates require compatible hardware, a GDFU target bootloader, and a compatible firmware package.

See the [target board list](https://github.com/jbrazio/gdfu-bootloader#supported-hardware) and the [Companion Bootloader board list](https://github.com/jbrazio/gdfu-bootloader#companion-bootloader) for supported boards and their validation status. A successful software build alone does not confirm that radio updates work on a board.

## Before you start

You need:

- A phone or computer with Bluetooth Low Energy, also called BLE.
- The GDFU app for Android or iOS.
- A proxy from option A or B below.
- A supported target radio with a GDFU target bootloader.
- A firmware package for that target. You can download one through the app or import a compatible Nordic DFU ZIP package.
- A USB data cable and a compatible computer browser for the initial bootloader installation.

Use antennas and radio hardware for the selected frequency band. Follow local radio regulations. Keep both radios powered during an update.

> Back up the radio's configuration before you change its bootloader or firmware. Some installation methods erase the installed firmware. Check the package instructions before you flash it.

## Step 1. Choose A or B

### A. Use a standalone proxy

Choose this option if you want a separate device for firmware updates. Your personal radio does not need to act as the proxy.

```text
Phone or computer → Bluetooth → Standalone proxy → Radio link → Target
```

1. Choose a board from the [GDFU Proxy supported hardware list](https://github.com/jbrazio/gdfu-proxy#supported-hardware).
2. Open the [meshcore.pt firmware installer](https://www.meshcore.pt/en/tools/flasher) and select your board. If **GDFU Proxy** is available, select it and follow the installation prompts. If it is not available for your board, follow the [proxy installation instructions](https://github.com/jbrazio/gdfu-proxy).
3. Connect an antenna for the band you will use, then power the proxy.
4. Continue to [Step 2](#step-2-prepare-the-target-radio).

A standalone proxy uses an ESP32 board with a compatible radio. It can store firmware packages on the board.

### B. Use the special bootloader on your personal radio

Choose this option if you want your supported personal radio to act as the proxy instead of using a separate ESP32 board.

```text
Phone or computer → Bluetooth → Personal radio in companion DFU mode → Radio link → Target
```

The special bootloader is called the **GDFU Companion Bootloader**. Check the [supported personal radios](https://github.com/jbrazio/gdfu-bootloader#companion-bootloader) before you start.

1. Connect your personal radio to the computer with a USB data cable.
2. Open the [meshcore.pt bootloader flasher](https://www.meshcore.pt/en/tools/bootloader).
3. Select the exact board and the GDFU Companion Bootloader for it. Use the [Companion Bootloader instructions](https://github.com/jbrazio/gdfu-bootloader#companion-bootloader) to check the correct image and installation method. If the flasher does not offer a matching image, stop and use those instructions instead.
4. Follow the flasher prompts to select the USB port and install the bootloader.
5. Hold the DFU button while you reset the radio to start companion DFU mode.
6. Continue to [Step 2](#step-2-prepare-the-target-radio).

A normal reset starts your installed radio firmware as usual. While the radio is in companion DFU mode, it acts as the GDFU proxy instead of running that firmware.

The Companion Bootloader does not store firmware packages. The app sends each package from the phone or computer. One companion image supports the 433, 868 and 915 MHz profiles, but the radio hardware and antenna must support the band you select.

> The Companion Bootloader is for the radio that sends the update. It is not the target bootloader for the radio that receives the update. These are different bootloader roles.

## Step 2. Prepare the target radio

Do this for every radio you want to update through GDFU, regardless of whether you chose A or B.

1. Check that the target is in the [GDFU Bootloader hardware list](https://github.com/jbrazio/gdfu-bootloader#supported-hardware).
2. Back up its configuration and connect it to the computer by USB.
3. Open the [meshcore.pt bootloader flasher](https://www.meshcore.pt/en/tools/bootloader).
4. Select the exact board and its GDFU target bootloader. Target packages use the `repeater` name. Do not select the Companion Bootloader for this role.
5. Select the target bootloader's frequency band to match your hardware and local regulations. Note the profile because you must use the same one in the app.
6. Follow the flasher prompts to select the port and install the bootloader. If a matching image is not available, use the [GDFU Bootloader instructions](https://github.com/jbrazio/gdfu-bootloader) rather than an image for a different board.
7. If the installation erased the radio firmware, install compatible firmware before returning the radio to normal use. The [meshcore.pt firmware flasher](https://www.meshcore.pt/en/tools/flasher) is a separate tool from the bootloader flasher.

This is the initial preparation. You do not need to repeat it for each normal firmware update, provided the target keeps a compatible GDFU bootloader.

## Step 3. Connect the app to the proxy

1. Enable Bluetooth on your phone or computer.
2. Power the standalone proxy, or start your personal radio in companion DFU mode.
3. Open GDFU and allow the Bluetooth permissions it requests.
4. Scan for proxies, select yours, and connect from within GDFU.
5. Select the radio profile that matches the target bootloader. The band used for normal MeshCore or Meshtastic communication does not replace this GDFU profile setting.

Keep the phone or computer within Bluetooth range of the proxy. The proxy, not the phone, communicates with the target over the radio link.

> **Android with an ESP32 proxy:** If Android shows a Bluetooth pairing request while you connect in GDFU, cancel that request. Then continue in GDFU. Accepting it can leave the app connected without radio-profile controls or discovered targets.

## Step 4. Find the target

1. Put the target into radio DFU mode. Use the instructions for its board and installed bootloader. USB DFU mode and radio DFU mode are not the same thing.
2. In GDFU, select **Discover targets**.
3. Select the target you want to update. Check its board model before you continue.

The target must be within radio range of the proxy. GDFU uses its own GFSK radio link for updates, not MeshCore or Meshtastic mesh routing. Do not expect other mesh nodes to forward the update.

If no target appears, check its power, DFU mode, antenna and frequency profile. Move the proxy closer to the target for the first test, then scan again.

## Step 5. Select and install firmware

1. Open the firmware library and choose the firmware project you need, or import a compatible DFU ZIP package.
2. Select the release and package for the target's exact board and role.
3. Check that you selected the correct target and package. Read any compatibility warnings before you continue.
4. Start the update and monitor its progress. Keep the app connected and both radios powered.
5. Wait for the app to report the result. Check that the target starts and runs the expected firmware.

The app checks the firmware package before transfer, including its format, payload and compatibility information. These checks do not make a package for another board safe to install.

You can save packages in the app for later use. A standalone proxy can also store packages. The Companion Bootloader cannot.

### Bootloader updates need extra care

A normal firmware update and a bootloader update are different operations. A bootloader update can change whether future radio updates remain possible.

- For a target bootloader update over radio, use the matching `_s140` package. This erases the installed firmware. Plan to reinstall that firmware over USB or SWD afterwards.
- A `_nosd.zip` bootloader package is for USB serial DFU, not radio DFU. It can preserve firmware and settings when the installed firmware fits the required memory layout.
- Installing a bootloader without GDFU radio support removes the ability to update that target through GDFU radio DFU.

Read the [bootloader update instructions](https://github.com/jbrazio/gdfu-bootloader#updating-an-installed-bootloader) before you proceed.

## Protect a target with a device key

Without a key, anyone in radio range with a proxy can erase or replace the firmware of a target. A device key closes that gap. The app encrypts the firmware and the target refuses every radio update that was not made with its key. This is optional. A target without a key updates as before.

You need a proxy, a target bootloader and target firmware that support device keys. Setting a key uses the `set gdfu.key` command of the target's mesh firmware. If the node does not know that command, you cannot protect it yet.

> **Update the proxy first.** An older proxy cannot relay the data that an authenticated update needs. Once the app stores a key for a target, it refuses to update that target through an older proxy.

### Set a key

1. Stay near the target. If its bootloader or firmware does not support device keys, update both first, using the order below. The updates you make before the key is set are not protected.
2. In GDFU, discover the target, select it, and open **Device keys**.
3. Select **Create key** and save the backup file. The app shows the command for the node only after that.
4. In your mesh app, log in to the target as administrator and send the command. The node rejects it while the administrator password is still the default.
   If you have the node at hand, send the command over its serial console, by USB or UART, instead. This is the recommended way. After that, nobody can change or remove the key over the mesh, not even with the administrator password.
5. Compare the fingerprint in the reply with the one in GDFU. They must be the same.
6. Delete the command from the history of the mesh app, because it contains the key.

| Bootloader on the node today | Order |
| --- | --- |
| OTAFIX | Firmware with `gdfu.key`, set the key, new GDFU bootloader, then firmware again. With this order the node never accepts unprotected GDFU updates. |
| GDFU | New GDFU bootloader, firmware with `gdfu.key`, then set the key. Do all of it in one visit. |

Create a separate key for every node. Android keeps the keys encrypted with the Android Keystore and iOS keeps them in the Keychain. A browser has no such protection, so anyone with access to the browser profile can read them.

### Key status in the target list

The lock next to the target ID shows what the target itself reports. It appears even when the app cannot read its stored keys.

| Lock | Meaning |
| --- | --- |
| Closed | The target has a key. |
| Open | The bootloader supports keys, but the target has none. Anyone can update it. |
| None | The bootloader does not support keys or is too old to report that it does, or the proxy is too old to pass this on. |

The status text after the signal level also takes the keys in the app into account.

| Status | Meaning |
| --- | --- |
| Protected | The target has a key and the app has one for it. |
| Key missing | The target has a key that the app does not have. Import the backup file. |
| Wrong key | The key in the app is not the key on the target. The app checks this after you select the target. |
| Key storage damaged | The target cannot read its own key and refuses all radio updates. Set the key on the node again. The app checks this after you select the target. |
| No key | The target has no key. If the app stores a key for it, the app refuses the update. This status appears only when the app stores at least one key. |

### Back up, replace or remove a key

- **Back up.** **Export keys** saves all keys in one file, and **Import keys** reads it on another device. Anyone who has the file can update your targets, so store it safely.
- **Replace.** In **Device keys**, select **Replace key**, save the new backup and send the command. The app keeps using the old key until you confirm the fingerprint from the node's reply. A node accepts three keys over the mesh and three over a cable in its lifetime.
- **Remove.** Select **Remove protection** and send `set gdfu.key none` to the node. Discover the target again. When it no longer reports a key, select **Forget key**. The app does not forget the key on its own, because a forged beacon could then trick it into sending unencrypted firmware. Before you forget a key, check the node with `get gdfu.key`.
- **Cable only.** A node that answers `ERR: cable only` got its key over a cable. Send every later `set gdfu.key` command to it over the serial console.

### Recovery

| Situation | What to do |
| --- | --- |
| The update failed and you have the key | Update again with the same key. After a cancelled update the app waits up to about 35 seconds for the target. |
| You lost the key and the firmware still runs | Create a new key and set it over the mesh. If the node answers `ERR: cable only`, use its serial console. |
| You lost the key and the target has no firmware | Only physical access helps. Connect the target by USB or SWD. |
| All three mesh keys are used | The last key keeps working and you can still remove it. Set a new key over the serial console. |
| All three cable keys are used | The last key keeps working and you can still remove it over the cable. A new key needs a UICR erase over SWD. |
| Someone learned the administrator password and the key was set over a cable | Nobody can change or remove the key by radio. Change the password. |
| The app reports a damaged key storage on the target | Set the key on the node again. |
| The app cannot read its stored keys | It blocks all updates. Restart the app. If that does not help, select **Reset key store** in **Device keys** and import your backup. |
| You no longer want protection | Send `set gdfu.key none`, over the serial console if the key was set over a cable. Then select **Forget key**. |

### What a key does not protect against

- Someone can still jam the radio link and interrupt an update. The target then has no firmware until an update succeeds.
- Someone who records a valid update start that never reached the target can replay it for up to 60 seconds. That can erase the firmware, but it cannot install other firmware.
- USB updates stay open, and someone who holds the node can probably read its key.
- A lost phone exposes the keys it stores. Replace the key on each of those nodes.
- The key proves who sent the update, not that the firmware is genuine. If someone changed a release or a download, you install it with a valid key.
- A key that you set over the mesh travels in a mesh message. Someone who recorded that message and later gets the mesh private key of the node or the administrator can read the device key.
- A mesh administrator can replace or remove a key that was set over the mesh. Set the key over a cable to prevent this, and use a strong administrator password.
- The target accepts any firmware version from an app with the key, including older ones.
- Proxy replies are not authenticated, so a fake target can make the app report success. Check that the node runs the new firmware.
- App versions without device key support show "unknown error 16" for a protected target and warn that its firmware may be erased. That warning is wrong. The target refused the update and erased nothing.

## App platforms

| Platform | Bluetooth access | Requirements |
| --- | --- | --- |
| Android | Native BLE | An Android device with BLE and the required app permissions. |
| iOS | Native BLE | An iOS device with BLE and the required app permissions. |

## Projects using GDFU

These are independent projects. For support, use their own repositories.

- [GDFU Updater](https://github.com/recrof/GDFU_updater) is firmware for a portable LoRa board. The board stores firmware packages and updates targets over GDFU, without a laptop on site.
- [openHop GDFU plugin](https://github.com/recrof/openhop-gdfu-plugin) updates targets from an openHop Repeater dashboard, using one of the repeater's own SX1262 radios.
- [ZephCore](https://github.com/liquidraver/ZephCore) is MeshCore-compatible firmware built on Zephyr. On nRF52 boards with the GDFU bootloader, its `start ota` command starts radio DFU mode.

## Technical reference

### Radio profiles

The app sets the proxy's radio profile. It must match the target bootloader's profile.

| Profile ID | Frequency | Default |
| --- | --- | --- |
| `1` | 433.175 MHz | Yes |
| `2` | 864.1 MHz | No |
| `3` | 915 MHz | No |

The 868 MHz profile uses 864.1 MHz. All profiles use GFSK at 80 kbps, 28 kHz deviation, 187.2 kHz receive bandwidth, and a 32-bit preamble. The target bootloader's band is set by its installed image. Changing the proxy profile does not change the target's band.

### Projects and protocols

| Project | Role |
| --- | --- |
| [GDFU Application](https://github.com/jbrazio/gdfu) | Mobile app for target discovery and firmware updates. |
| [GDFU Proxy](https://github.com/jbrazio/gdfu-proxy) | ESP32 firmware that connects Bluetooth to the GDFU radio link. |
| [GDFU Bootloader](https://github.com/jbrazio/gdfu-bootloader) | Target bootloader and Companion Bootloader for supported nRF52840 radios. |

- [BLE protocol](https://github.com/jbrazio/gdfu-proxy/blob/master/docs/PROTOCOL_BLE.md)
- [GDFU radio protocol](https://github.com/jbrazio/gdfu-bootloader/blob/master/docs/PROTOCOL_DFU_GFSK.md)
- [Bluetooth transports and payload parsers](lib/bluetooth.ts)
- [DFU session and transfer logic](lib/dfu.ts)
- [Authenticated update cryptography](lib/auth.ts), specified in [gdfu-bootloader#78](https://github.com/jbrazio/gdfu-bootloader/issues/78)
- [Device key store](lib/keys.ts)
- [Firmware loading and validation](lib/firmware.ts)
- [Firmware compatibility tests](lib/compatibility.test.ts)
- [Radio frame codec tests](lib/codec.test.ts)
- [Proxy file management](lib/proxyFiles.ts)

Imported firmware must be a compatible Nordic DFU ZIP package containing `manifest.json` and its referenced `.dat` and `.bin` files. Keep the package intact when you import it.

## Development

The app uses Next.js 14 and Capacitor 8 for Android and iOS. Bluetooth access uses the native BLE plugin.

### Build and run

Requires Node.js 22 or later and npm. Native builds also require the Android or iOS toolchain.

```bash
npm ci                  # Install locked dependencies and enable the version hook.
npm run dev             # Start the development server at http://localhost:3000.
npm run build           # Build the app assets in out/.
```

For Android:

```bash
npm run android         # Build web assets and sync Android. Does not compile an APK.
npx cap open android    # Open Android Studio to build and install the app.
npm run run:android     # Alternatively, build and run on a connected device.
```

For iOS, on macOS with Xcode:

```bash
npm run ios             # Build web assets, sync, and compile with xcodebuild.
npm run run:ios         # Build web assets, sync, and run on a selected device.
```

Installing on an iOS device requires signing. Select your team under **Signing & Capabilities** in Xcode and do not commit that change.

### Testing

```bash
npm test                # Run protocol, DFU, package, UI helper, and asset checks.
npm run typecheck       # Check TypeScript types.
npm run lint            # Run Next.js lint checks.
```

To test the complete update path, use a BLE-capable device, a proxy, and a supported target. Discover the target, select compatible firmware, and complete an update. Unit tests do not validate native permissions, Bluetooth connectivity, or the physical radio link.

## Licensing

MIT. See [LICENSE](LICENSE). Dependencies, including Next.js, React, Capacitor, and the BLE plugin, keep their own licences.
