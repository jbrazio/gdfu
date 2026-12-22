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

The app has a firmware library for these sources. Select a package for the target's exact board and intended role. Support for a firmware family does not mean that every board or release has been tested. GDFU radio updates require compatible hardware, a GDFU target bootloader, and a compatible firmware package.

The Heltec T114 is hardware-tested for GDFU target updates and for use as a Companion Bootloader proxy. See the [bootloader hardware list](https://github.com/jbrazio/gdfu-bootloader#supported-hardware) for other boards and their validation status. A successful software build alone does not confirm that radio updates work on a board.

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
2. Install GDFU Proxy firmware. Follow the [proxy installation instructions](https://github.com/jbrazio/gdfu-proxy).
3. Connect an antenna for the band you will use, then power the proxy.
4. Continue to [Step 2](#step-2-prepare-the-target-radio).

A standalone proxy uses an ESP32 board with a compatible radio. It can store firmware packages on the board.

### B. Use the special bootloader on your personal radio

Choose this option if you want your supported personal radio to act as the proxy instead of using a separate ESP32 board.

```text
Phone or computer → Bluetooth → Personal radio in companion DFU mode → Radio link → Target
```

The special bootloader is called the **GDFU Companion Bootloader**. At present, the Heltec T114 is the only supported personal radio for this option.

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

## App platforms

| Platform | Bluetooth access | Requirements |
| --- | --- | --- |
| Android | Native BLE | An Android device with BLE and the required app permissions. |
| iOS | Native BLE | An iOS device with BLE and the required app permissions. |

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

### Versioning and releases

Versions use CalVer `YYYY.M.N`. `N` counts the builds made that month and restarts at 1 when the month changes in UTC. The build number `B` counts every build and never resets. Android uses it as `versionCode`, and iOS uses it as `CFBundleVersion`. Android and the app's About screen show `YYYY.M.N+B`.

Both numbers are in [version.json](version.json). The Build workflow updates them with `scripts/bump-version.py`, commits the change to `master`, and builds and tags that commit. Local builds show the version of the last CI build.

User-facing changes go in the `[Unreleased]` section of [CHANGELOG.md](CHANGELOG.md). The Build workflow runs daily at 06:00 UTC or on request, and sends builds to internal and closed testers. It skips a build if `master` has not changed since the last build. Production releases promote an existing build without rebuilding it.

## Licensing

MIT. See [LICENSE](LICENSE). Dependencies, including Next.js, React, Capacitor, and the BLE plugin, keep their own licences.
