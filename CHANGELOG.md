# Changelog

All notable changes to this project are documented in this file. Format inspired by [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow CalVer `YYYY.M.N`, where `N` counts the builds made that month. The build number `B` counts every build ever made. Android uses it as the versionCode and shows the version as `YYYY.M.N+B`; iOS uses it as the build number.

## [Unreleased]

## [2026.12.82] - 2026-12-31

### Added

- Device keys protect a target against updates from other people. The new Device keys screen creates a key for a target, saves a backup and shows the mesh command that sets the key on the node. You can also import, export, replace and forget keys, and the target list shows the key status of each target. If you have the node at hand, you can set the key over its serial console, and nobody can then change it over the mesh. If the app cannot read its stored keys, it blocks updates and offers a reset of the key store.
- Updates to a target with a device key are authenticated and encrypted. The app refuses the update, before anything is erased, when the key is missing or wrong, when the node has no key, or when the proxy is too old. After a cancelled update, "Try again" waits until the target is ready, for up to about 35 seconds. This needs the matching proxy and bootloader updates. Targets without a key update as before.
- The target list shows a closed lock next to a target that has a device key and an open lock next to one that supports keys but has none. The open lock needs a bootloader that reports key support.
- The app now supports the Heltec T096. The target list shows its name, its Meshtastic firmware is in the download list, and you get a warning if you select T096 firmware for a different board.

### Fixed

- On a weak radio link, updates no longer stop while the proxy can still succeed. The app waits up to about 2 minutes for the target to start the update, and up to about 30 seconds each time the target goes silent during the transfer or at the end. The screen shows that the proxy is still trying, and you can cancel until all the data is sent. ESP32 proxies older than 2026.12.4 stop trying to start the update after 30 seconds.
- If the target's final confirmation gets lost, the app checks whether the target went back to its bootloader. If it cannot tell, it asks you to check the version on the node instead of reporting a failure.
- After a short update, the app no longer reports that the target fell back into its bootloader when the new firmware started correctly.
- "Try again" no longer waits about 45 seconds when the target refused to start the update and nothing was erased.
- When an update fails after the target may have erased its firmware, the failed screen now says so and explains that you must flash firmware before you can use the target again. Before, this warning appeared only after a cancelled update.
- When a target refuses an _s140 package at the start, the app now explains that its bootloader is probably older than 2026.11.3 and needs a USB update. Before, it told you to send an _s140 package, even though you had.

## [2026.12.77] - 2026-12-25

### Fixed

- The app no longer starts a forced bootloader update through a proxy that cannot force it. Before, the target erased its firmware, received the whole image and then refused it. The app now asks you to update the ESP32 proxy to 2026.12.1 or the Companion Bootloader to 2026.12.4, and other updates still work with older proxies. Forced updates also warn that a target with an old bootloader can still refuse the update after its firmware is erased.

## [2026.12.76] - 2026-12-24

### Added

- Before an update the app checks that the bootloader or firmware package matches the target's board and band. A mismatch shows a warning and you can still force the update.
- You can now flash a bootloader that is not a GDFU build, such as OTAFIX, over radio after confirming. The target loses radio DFU afterwards. This needs the matching proxy and bootloader updates.
- ZephCore is a new firmware download source. It lists repeater builds only.
- GDFU Bootloader is a new firmware download source. It lists repeater builds only, and only the SoftDevice packages (_s140) when a release has them, because the target refuses bootloader-only packages (_nosd) over radio. Loading a _nosd package explains that it is a USB serial update that keeps the firmware.
- When connected to a Companion Bootloader, a Return to firmware button leaves the bootloader and starts the radio's own firmware, so you no longer have to reset the board. It is locked during an update and needs a Companion Bootloader with REBOOT_TO_APP support. The app waits for the bootloader to close the link; if it stays connected because the bootloader is too old or busy, the app says so and keeps the connection.

### Changed

- The README now has a step-by-step setup guide for standalone proxies and personal radios, with meshcore.pt installer links, supported firmware, and Android pairing instructions.
- The About dialog has a new look: brand-coloured header, credits as name tags, and an updated special thanks list.
- The bootloader help now explains the radio path (_s140, firmware erased) and the USB path (_nosd.zip, firmware kept), and the code 15 message no longer refers to a confirmation the app does not offer.
- After a bootloader update over radio the app tells you the firmware was erased and must be reflashed.
- The update result now shows two checks: the image validated on the target, and the target rebooted into it (for a bootloader, with the bootloader for the right board, named in the message). A forced bootloader update that cannot be confirmed over radio is reported as such, with a reminder that the firmware was erased, instead of as a failure.
- After a successful update, the time taken and bytes transferred stay on screen. The button becomes "Flash another target", which clears the target and firmware choices but keeps the proxy connected.
- The firmware download list now labels the meshcore.io source "MeshCore" instead of "Community", and the source order has been updated.
- Each firmware download source now lists its 5 newest releases and always includes at least one stable release.
- Firmware names now show the radio band, on both stable releases and pre-releases, when the file has one, for example "Heltec T114 Bootloader (433)". The offline library shows the band as a chip.
- Firmware names now capitalise each word and spell acronyms such as RS232, TCXO and BLE in capitals.
- The offline library is now sorted by file name.
- On connect, the app now switches a Companion Bootloader to the last radio profile and TX power used with that board, or to 868 MHz the first time. ESP32 proxies keep their saved settings. Both now advertise as `GDFU 0x` and the last 7 hex digits of the board's BLE address. The app tells them apart by checking for the file storage only the ESP32 proxy has.

### Fixed

- "Try again" straight after a cancelled update now waits up to 10 seconds for the target to answer. Before, it could fail with "no longer beaconing" although the target was in range.
- Cancelling an update after the target has started erasing now warns that its firmware may be gone and must be flashed again. Before, the app always said that the device kept its current firmware.
- In the browser, the proxy picker also finds proxies by their GDFU service, so a radio that macOS still knows under an older name (for example `SCAP_DFU`) now shows up.
- The BLE and FSK signal indicators now show four bars at -60 dBm or better. Before, they stopped at three.
- An ESP32 proxy no longer loses its radio profile and TX power when its file storage cannot be read during connection. Before, the app could take it for a Companion Bootloader and switch it to 868 MHz.
- Disconnecting while an update is being verified now stops that verification. Before, it could keep running and cancel the next update after you reconnected.
- Cancel is now disabled while the target validates the image. Before, a late cancel could report "Update cancelled" although the target had accepted the new image.
- The result of a finished update no longer changes when you select another file. Before, selecting firmware after a bootloader update could replace the reminder to reflash the firmware with a firmware success message.
- Selecting a bootloader-only package (_nosd) now shows straight away that it is a USB-only update. Before, the warning appeared only after you selected a target.
- A refused bootloader package now explains that it is not a GFSK build for the target, instead of reporting invalid image metadata.
- Leaving the proxy storage screen no longer sometimes clears the proxy details, selected target or chosen firmware.
- European Portuguese now uses the pre-Acordo spelling throughout ("actualização", "seleccione").
- If the proxy link drops while the app is in the background, the app now shows it as disconnected instead of reporting "Not connected to device" on retry.
- Disconnecting from the proxy now clears the target list, chosen firmware and update progress. If the link drops by itself, the app keeps the chosen firmware, so you only need to reconnect.

## [2026.12.52] - 2026-12-08

### Added

- Meshtastic is a new firmware source. It lists the latest stable release and the four latest pre-releases, newest first, with packages for the boards the GDFU bootloader supports.
- On iOS, searching Spotlight for firmware, meshcore, LoRa, nRF52 and similar terms now finds the app.

## [2026.11.49] - 2026-11-30

### Added

- You can import and flash SoftDevice and bootloader packages, such as the bootloader's `_s140_6.1.1.zip` release file. The app reports success when the target beacons again from its new bootloader. Flash an application afterwards. This needs the latest bootloader and proxy.
- The target list shows each target's board model, such as Heltec T114, when its bootloader and the proxy report it.
- The tutorial can be opened again from the About dialog.
- Firmware ZIPs are accepted whatever `.dat` and `.bin` file names their `manifest.json` gives, so ZephCore and other renamed packages can be imported and flashed.
- The screen stays on during an update, so the phone no longer locks or sleeps mid-flash.
- The proxy card offers the 915 MHz radio profile when the proxy supports it. Older proxies only list 433 and 868 MHz.

### Changed

- Saved firmware shows the board name with a role chip (repeater, bridge, companion…) and the full file name underneath, which scrolls when it is too long. Only imported files show the date they were saved.

## [2026.11.40] - 2026-11-24

### Added

- Available in eight languages: English (British), Portuguese (European and Brazilian), Chinese (Simplified), French, German, Korean and Spanish, selected automatically from the device language.
- First-run tutorial covering the full setup: how the phone, proxy and repeater work together, flashing the proxy, installing the repeater bootloader, then connecting, selecting a target, downloading firmware and updating.
- Signal strength for both links in the header: BLE to the proxy and FSK to the target, both updated live during an update.
- About dialog with the app version, credits and open-source licences.
- The app version is shown at the bottom of the main screen.
- Privacy policy: no account, no ads, no analytics, no personal data collected.

### Changed

- Refreshed the tutorial setup illustrations and reduced the Android app size with code and resource shrinking.
- Firmware updates on iPhone stream data packets back-to-back, keeping the proxy buffer full instead of slowing down and failing mid-update.
- Bluetooth signal strength refreshes every 10 seconds during firmware updates on iOS and Android, instead of every second.
- Redesigned interface with numbered cards (1–4) that follow the update flow and a new colour scheme in light and dark mode.
- Update card: a checklist shows when the proxy, target and firmware are ready. During an update it shows a percentage, the time left and a reminder to keep the phone near the proxy, then a validating message while the device checks the new firmware and restarts.
- Firmware card: saved firmware is listed first, showing board, version, size and source. Downloads show only repeater builds, selected by board name.
- Targets and proxy cards: a single main action each, signal shown in dBm, radio frequency shown to three decimal places with shorter frequency and BW labels, radio profiles labelled by band (433 / 868 MHz), and TX power applied as soon as it is selected.
- Proxy storage: each file shows its board, version, size and where it is stored (phone or proxy), with a clearly labelled action on each row.

### Fixed

- The firmware dropdown only lists releases with repeater ZIPs, marks the latest stable release as "stable" and selects it by default, even when newer pre-releases appear first.
- Saved firmware versions now retain release-candidate suffixes such as `-rc2`.
- Content and notifications at the bottom of the screen are no longer hidden behind the Android navigation bar.
- An update is only reported as complete once the target has rebooted into the new firmware; if it falls back into the bootloader, the update is reported as failed (requires the latest bootloader).
- A failed update keeps its error message on screen.
- Retrying straight after a failed update now explains that the target is still busy and that you can retry in about 30 seconds, instead of reporting a profile mismatch.
- Dropdown menus no longer fill the screen, and long names wrap.
- The Android back button closes open menus and dialogs.

