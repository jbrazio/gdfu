"use client";

/** Proxy connection card: connect/disconnect, capabilities, radio config. */

import BluetoothIcon from "@mui/icons-material/Bluetooth";
import BluetoothDisabledIcon from "@mui/icons-material/BluetoothDisabled";
import BluetoothSearchingIcon from "@mui/icons-material/BluetoothSearching";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import RouterIcon from "@mui/icons-material/Router";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import FormControl from "@mui/material/FormControl";
import InputLabel from "@mui/material/InputLabel";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import LinearProgress from "@mui/material/LinearProgress";
import { CardTitle } from "@/components/CardTitle";
import { useSetProxyStatus } from "@/components/ProxyStatus";
import { SignalStrength } from "@/components/SignalStrength";
import { formatSize } from "@/components/StorageManager";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  GDFU_CHAR_UUIDS,
  companionRadioId,
  companionStartupProfile,
  companionStartupTxPower,
  isNativeBleRuntime,
  TX_POWER_MAX_DBM,
  TX_POWER_MIN_DBM,
  parseRadioConfig,
  parseVersionCaps,
  encodeRadioConfig,
  type ConnectionState,
  type DiscoveredProxy,
  type ProxyVersionCaps,
  type RadioConfig,
  waitUntilDisconnected,
} from "@/lib/bluetooth";
import { PROFILE_LABEL, type GdfuBle } from "@/lib/bluetooth";
import { Command, encodeCommand } from "@/lib/dfu";
import { proxyCanForce } from "@/lib/compat";
import { probeProxyStorage, type ProxyStorage } from "@/lib/proxyFiles";
import { AppError, useErrorText, useT } from "@/lib/i18n";

const PROFILE_KEY = "gdfu.companionProfile.";
const TX_POWER_KEY = "gdfu.companionTxPower.";

// The Companion Bootloader resets at most 1 s after it accepts REBOOT_TO_APP.
const REBOOT_WAIT_MS = 1500;

export function ProxySection({
  connection,
  ble,
  nativeRuntime,
  proxies,
  scanningProxies,
  proxyError,
  nativeBleUnavailable,
  onConnect,
  onScanProxies,
  onSelectProxy,
  onDisconnect,
  onManageStorage,
  storage,
  onStorage,
  onRadioConfig,
  onCanForce,
  dfuActive,
}: {
  connection: ConnectionState;
  dfuActive: boolean;
  ble: RefObject<GdfuBle | null>;
  nativeRuntime: boolean;
  proxies: DiscoveredProxy[];
  scanningProxies: boolean;
  proxyError: unknown;
  nativeBleUnavailable: boolean;
  onConnect: () => Promise<void>;
  onScanProxies: () => Promise<void>;
  onSelectProxy: (deviceId: string) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onManageStorage: () => void;
  storage: ProxyStorage | null;
  onStorage: (storage: ProxyStorage | null) => void;
  onRadioConfig: (config: RadioConfig | null) => void;
  onCanForce: (canForce: boolean) => void;
}): React.ReactElement {
  const t = useT();
  const errorText = useErrorText();
  const [caps, setCaps] = useState<ProxyVersionCaps | null>(null);
  const [release, setRelease] = useState<string | null>(null);
  const [config, setConfig] = useState<RadioConfig | null>(null);
  const [configError, setConfigError] = useState<unknown>(null);
  const [bleUnsupported, setBleUnsupported] = useState(false);
  const [rssi, setRssi] = useState<number | null>(null);
  // Set on connect; null for ESP32 proxies.
  const companionId = useRef<string | null>(null);
  const [isCompanion, setIsCompanion] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!isNativeBleRuntime() && typeof navigator !== "undefined" && !("bluetooth" in navigator)) {
      setBleUnsupported(true);
    }
  }, []);

  const refresh = useCallback(async () => {
    const client = ble.current;
    if (!client?.isConnected) {
      return;
    }
    const [capsRaw, releaseRaw, configRaw, storageProbe] = await Promise.all([
      client.readCharacteristic(GDFU_CHAR_UUIDS.versionCaps),
      client.readCharacteristic(GDFU_CHAR_UUIDS.release).catch(() => null),
      client.readCharacteristic(GDFU_CHAR_UUIDS.radioConfig),
      probeProxyStorage(client),
    ]);
    onStorage(storageProbe.storage);
    const releaseText = releaseRaw ? new TextDecoder().decode(releaseRaw) : null;
    onCanForce(proxyCanForce(releaseText, storageProbe.hasStorage));
    const parsedCaps = parseVersionCaps(capsRaw);
    let parsedConfig = parseRadioConfig(configRaw);
    // The ESP32 proxy reports the profile and TX power it keeps in NVS. The Companion Bootloader
    // always boots on 433 MHz with its default TX power, so restore the last profile and TX power
    // used with this radio, or 868 MHz and the boot TX power the first time. Only when storage is
    // known to be absent: an inconclusive probe may be an ESP32, which would persist the change.
    const radioId = companionRadioId(client.proxyName, storageProbe.hasStorage !== false);
    companionId.current = radioId;
    setIsCompanion(radioId !== null);
    if (radioId && parsedConfig) {
      const profile = companionStartupProfile(
        localStorage.getItem(PROFILE_KEY + radioId),
        (p) => !parsedCaps || (parsedCaps.profilesMask & (1 << (p - 1))) !== 0,
      );
      try {
        if (profile !== null && profile !== parsedConfig.profile) {
          await client.writeCharacteristic(GDFU_CHAR_UUIDS.radioConfig, encodeRadioConfig({ ...parsedConfig, profile }));
          parsedConfig = parseRadioConfig(await client.readCharacteristic(GDFU_CHAR_UUIDS.radioConfig));
        }
        // After the profile, in case switching profile resets the TX power.
        const power = companionStartupTxPower(localStorage.getItem(TX_POWER_KEY + radioId));
        if (power !== null && parsedConfig && power !== parsedConfig.txPowerDbm) {
          await client.writeCharacteristic(GDFU_CHAR_UUIDS.txPower, new Uint8Array([power]).buffer);
          parsedConfig = parseRadioConfig(await client.readCharacteristic(GDFU_CHAR_UUIDS.radioConfig));
        }
      } catch (error) {
        setConfigError(error); // keep the settings the proxy last reported
      }
    }
    setCaps(parsedCaps);
    setRelease(releaseText);
    setConfig(parsedConfig);
    onRadioConfig(parsedConfig);
  }, [ble, onCanForce, onRadioConfig, onStorage]);

  useEffect(() => {
    if (connection === "connected") {
      void refresh();
    } else {
      setCaps(null);
      setRelease(null);
      setConfig(null);
      setRssi(null);
      companionId.current = null;
      setIsCompanion(false);
      setLeaving(false);
      onStorage(null);
      onRadioConfig(null);
      onCanForce(false);
    }
  }, [connection, onCanForce, onRadioConfig, onStorage, refresh]);

  const setProxyStatus = useSetProxyStatus();
  useEffect(() => {
    setProxyStatus({ connection, rssi: connection === "connected" ? rssi : null });
  }, [connection, rssi, setProxyStatus]);

  useEffect(() => {
    if (connection !== "connected") {
      return;
    }
    let cancelled = false;
    const pollRssi = async (): Promise<void> => {
      try {
        const value = await ble.current?.readRssi();
        if (!cancelled && value !== null && value !== undefined) {
          setRssi(value);
        }
      } catch {
        // Keep the most recent valid signal indicator.
      }
    };
    if (!dfuActive) void pollRssi();
    const timer = setInterval(() => void pollRssi(), dfuActive ? 10000 : 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [ble, connection, dfuActive]);

  const applyTxPower = useCallback(
    async (power: number) => {
      setConfigError(null);
      const client = ble.current;
      if (!client?.isConnected) {
        return;
      }
      try {
        await client.writeCharacteristic(GDFU_CHAR_UUIDS.txPower, new Uint8Array([power]).buffer);
        const updated = parseRadioConfig(await client.readCharacteristic(GDFU_CHAR_UUIDS.radioConfig));
        const radioId = companionId.current;
        if (radioId && updated) {
          localStorage.setItem(TX_POWER_KEY + radioId, String(updated.txPowerDbm));
        }
        setConfig(updated);
        onRadioConfig(updated);
      } catch (error) {
        setConfigError(error);
      }
    },
    [ble, onRadioConfig],
  );

  // The Companion Bootloader refuses this with BUSY during an update, so the button is locked then too.
  // When it accepts, it closes the link about 100 ms after the write and resets within 1 s. That
  // disconnect is the only proof it took the command: a write response alone also comes from an
  // older bootloader that ignores the opcode, so wait for the drop instead of disconnecting here.
  const returnToFirmware = useCallback(async () => {
    setConfigError(null);
    const client = ble.current;
    if (!client?.isConnected) {
      return;
    }
    setLeaving(true);
    try {
      client.expectDisconnect(true);
      await client.writeCharacteristic(GDFU_CHAR_UUIDS.command, encodeCommand(Command.RebootToApp));
      if (!(await waitUntilDisconnected(() => client.isConnected, REBOOT_WAIT_MS))) {
        throw new AppError("returnToFirmwareNotLeft");
      }
    } catch (error) {
      client.expectDisconnect(false);
      setLeaving(false);
      setConfigError(error);
    }
  }, [ble]);

  const profiles = [1, 2, 3].filter((profile) => !caps || (caps.profilesMask & (1 << (profile - 1))) !== 0);

  const applyProfile = useCallback(
    async (profile: number) => {
      setConfigError(null);
      const client = ble.current;
      const current = config;
      if (!client?.isConnected || !current) {
        return;
      }
      try {
        await client.writeCharacteristic(
          GDFU_CHAR_UUIDS.radioConfig,
          encodeRadioConfig({ ...current, profile }),
        );
        const raw = await client.readCharacteristic(GDFU_CHAR_UUIDS.radioConfig);
        const updated = parseRadioConfig(raw);
        const radioId = companionId.current;
        if (radioId && updated) {
          localStorage.setItem(PROFILE_KEY + radioId, String(updated.profile));
        }
        setConfig(updated);
        onRadioConfig(updated);
      } catch (error) {
        setConfigError(error);
      }
    },
    [ble, config, onRadioConfig],
  );

  const connected = connection === "connected";
  const locked = !connected || dfuActive;
  // ponytail: proxy firmware accepts 10–22 dBm; keep an out-of-range current value selectable.
  const powers = [...new Set([...Array.from({ length: TX_POWER_MAX_DBM - TX_POWER_MIN_DBM + 1 }, (_, i) => TX_POWER_MIN_DBM + i), ...(config ? [config.txPowerDbm] : [])])].sort((a, b) => a - b);
  const firmware = release ?? (caps ? `v${caps.firmwareVersion}` : null);

  return (
    <Paper sx={{ p: 2 }} variant="outlined">
      <Stack spacing={2}>
        <CardTitle
          step={1}
          icon={<RouterIcon color="primary" />}
          title={t("proxyTitle")}
          help={connected && firmware ? t("proxyFirmware", { version: firmware }) : t("proxyHelp")}
          trailing={
            connected ? (
              <Button size="small" color="inherit" startIcon={<BluetoothDisabledIcon />} onClick={() => void onDisconnect()}>
                {t("disconnect")}
              </Button>
            ) : undefined
          }
        />
        {bleUnsupported && <Alert severity="warning">{t("webBleUnavailable")}</Alert>}
        {nativeBleUnavailable && <Alert severity="error">{t("bleUnavailable")}</Alert>}
        {proxyError != null && <Alert severity="error">{errorText(proxyError)}</Alert>}
        {!connected &&
          (nativeRuntime ? (
            <Button
              variant="contained"
              size="large"
              fullWidth
              startIcon={<BluetoothSearchingIcon />}
              onClick={() => void onScanProxies()}
              disabled={connection !== "disconnected" || scanningProxies || nativeBleUnavailable}
            >
              {scanningProxies ? t("scanning") : connection === "connecting" ? t("connecting") : t("scanProxies")}
            </Button>
          ) : (
            <Button
              variant="contained"
              size="large"
              fullWidth
              startIcon={<BluetoothIcon />}
              onClick={() => void onConnect()}
              disabled={connection !== "disconnected" || bleUnsupported}
            >
              {connection === "connecting" ? t("connecting") : t("connectProxy")}
            </Button>
          ))}
        {nativeRuntime && proxies.length > 0 && connection === "disconnected" && (
          <List dense disablePadding>
            {proxies.map((proxy) => (
              <ListItem key={proxy.deviceId} disablePadding>
                <ListItemButton onClick={() => void onSelectProxy(proxy.deviceId)}>
                  <ListItemText primary={proxy.name} secondary={proxy.deviceId} />
                  {proxy.rssi !== null && <SignalStrength rssi={proxy.rssi} />}
                </ListItemButton>
              </ListItem>
            ))}
          </List>
        )}

        {config && (
          <Stack spacing={2}>
            <Stack spacing={0.75}>
              <Stack direction="row" spacing={1} useFlexGap>
                <FormControl size="small" sx={{ flex: 1 }}>
                  <InputLabel id="profile-label">{t("profile")}</InputLabel>
                  <Select
                    labelId="profile-label"
                    label={t("profile")}
                    value={String(config.profile)}
                    onChange={(event) => void applyProfile(Number(event.target.value))}
                    disabled={locked}
                  >
                    {profiles.map((profile) => (
                      <MenuItem key={profile} value={String(profile)}>
                        {PROFILE_LABEL[profile] ?? t("profileN", { n: profile })}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                <FormControl size="small" sx={{ flex: 1 }}>
                  <InputLabel id="tx-power-label">{t("txPower")}</InputLabel>
                  <Select
                    labelId="tx-power-label"
                    label={t("txPower")}
                    value={String(config.txPowerDbm)}
                    onChange={(event) => void applyTxPower(Number(event.target.value))}
                    disabled={locked}
                  >
                    {powers.map((power) => (
                      <MenuItem key={power} value={String(power)}>
                        {power} dBm
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {t("radioInfo", { freq: (config.freqHz / 1_000_000).toFixed(3), bw: (config.rxBwHz / 1_000).toFixed(1) })}
              </Typography>
            </Stack>
            {storage && (
              <Stack spacing={0.75}>
                <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
                  <Stack>
                    <Typography variant="subtitle2">{t("proxyStorage")}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t("storageBytes", { used: formatSize(storage.usedBytes), total: formatSize(storage.totalBytes) })}
                    </Typography>
                  </Stack>
                  <Button size="small" endIcon={<ChevronRightIcon />} onClick={onManageStorage} disabled={locked}>
                    {t("manageStorage")}
                  </Button>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  value={storage.totalBytes > 0 ? (storage.usedBytes / storage.totalBytes) * 100 : 0}
                  sx={{ height: 6, borderRadius: 3 }}
                />
              </Stack>
            )}
            {isCompanion && (
              <Stack spacing={0.75}>
                <Button
                  variant="outlined"
                  startIcon={<RestartAltIcon />}
                  onClick={() => void returnToFirmware()}
                  disabled={locked || leaving}
                >
                  {t("returnToFirmware")}
                </Button>
                <Typography variant="caption" color="text.secondary">
                  {t("returnToFirmwareHelp")}
                </Typography>
              </Stack>
            )}
            {configError != null && <Alert severity="error">{errorText(configError)}</Alert>}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
