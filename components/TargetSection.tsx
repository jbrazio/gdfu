"use client";

/** Target discovery card: poll DISCOVERY, list targets, select one. */

import KeyIcon from "@mui/icons-material/Key";
import LockIcon from "@mui/icons-material/Lock";
import LockOpenIcon from "@mui/icons-material/LockOpen";
import RadarIcon from "@mui/icons-material/Radar";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Paper from "@mui/material/Paper";
import Radio from "@mui/material/Radio";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import { CardTitle } from "@/components/CardTitle";
import { SignalStrength } from "@/components/SignalStrength";
import { BOARD_NAMES, CAP_AUTH, CAP_AUTH_SUPPORTED, PROFILE_LABEL, type DiscoveredTarget } from "@/lib/bluetooth";
import { useT, type MessageKey } from "@/lib/i18n";
import { hexId, keyStatus, type KeyMap, type KeyStatus } from "@/lib/keys";

const KEY_STATUS: Record<KeyStatus, { label: MessageKey; color: string }> = {
  none: { label: "keyStatusNone", color: "text.secondary" },
  protected: { label: "keyStatusProtected", color: "success.main" },
  missing: { label: "keyStatusMissing", color: "warning.main" },
  wrong: { label: "keyStatusWrong", color: "error.main" },
  damaged: { label: "keyStatusDamaged", color: "error.main" },
};

export function TargetSection({
  connected,
  targets,
  selectedTarget,
  discovering,
  dfuActive,
  onSelect,
  onStartDiscovery,
  keys,
  keysUnreadable,
  proxyAuth,
  selectedFingerprint,
  onManageKeys,
}: {
  connected: boolean;
  targets: DiscoveredTarget[];
  selectedTarget: DiscoveredTarget | null;
  discovering: boolean;
  dfuActive: boolean;
  onSelect: (target: DiscoveredTarget) => void;
  onStartDiscovery: () => void;
  keys: KeyMap;
  /** The store cannot be read: show no key status instead of a wrong one. */
  keysUnreadable: boolean;
  /** The proxy can relay authenticated updates and reports which targets hold a key. */
  proxyAuth: boolean;
  /** Fingerprint in the beacon of the selected target; null while unknown. */
  selectedFingerprint: Uint8Array | null;
  onManageKeys: () => void;
}): React.ReactElement {
  const t = useT();
  // Remember a finished scan so an empty result can say so instead of showing nothing.
  const [scanned, setScanned] = useState(false);
  useEffect(() => {
    if (discovering) setScanned(true);
  }, [discovering]);
  useEffect(() => {
    if (!connected) setScanned(false);
  }, [connected]);

  const hasResults = targets.length > 0;
  const statusOf = (target: DiscoveredTarget): KeyStatus | null =>
    keysUnreadable ? null : keyStatus({
      caps: target.caps ?? 0,
      storedKey: keys.get(target.targetId) ?? null,
      fingerprint: selectedTarget?.targetId === target.targetId ? selectedFingerprint : null,
      proxyAuth,
    });
  // From the live list: the selection keeps the beacon data of the moment it was made.
  const current = targets.find((target) => target.targetId === selectedTarget?.targetId) ?? selectedTarget;
  const keyRemoved = current !== null && keys.has(current.targetId) && statusOf(current) === "none";
  return (
    <Paper sx={{ p: 2 }} variant="outlined">
      <Stack spacing={2}>
        <CardTitle
          step={2}
          icon={<RadarIcon color="primary" />}
          title={t("targetsTitle")}
          help={selectedTarget ? t("targetSelected", { id: hexId(selectedTarget.targetId) }) : t("targetsHelp")}
          trailing={
            connected && !discovering && (hasResults || scanned) ? (
              <Button size="small" color="inherit" startIcon={<RefreshIcon />} sx={{ flexShrink: 0, whiteSpace: "nowrap" }} onClick={onStartDiscovery} disabled={discovering || dfuActive}>
                {t("scanAgain")}
              </Button>
            ) : undefined
          }
        />
        {!connected && (
          <Typography variant="body2" color="text.secondary">
            {t("connectProxyFirst")}
          </Typography>
        )}
        {connected && !hasResults && !scanned && (
          <Button variant="contained" size="large" fullWidth startIcon={<SearchIcon />} onClick={onStartDiscovery} disabled={discovering || dfuActive}>
            {t("discoverTargets")}
          </Button>
        )}
        {connected && discovering && (
          <Stack spacing={0.75}>
            <LinearProgress sx={{ height: 4, borderRadius: 2 }} />
            {!hasResults && (
              <Typography variant="caption" color="text.secondary">
                {t("listening")}
              </Typography>
            )}
          </Stack>
        )}
        {connected && scanned && !discovering && !hasResults && <Alert severity="info">{t("noTargets")}</Alert>}
        {hasResults && (
          <List disablePadding sx={{ display: "grid", gap: 1 }} role="radiogroup" aria-label={t("targetsTitle")}>
            {targets.map((target) => {
              const selected = selectedTarget?.targetId === target.targetId;
              const status = statusOf(target);
              // Without any stored key, plain targets look the same as before device keys existed.
              const keyLabel = status && (status !== "none" || keys.size > 0) ? KEY_STATUS[status] : null;
              // From the beacon only, so it also shows when the key store cannot be read.
              const caps = target.caps ?? 0;
              const lock = caps & CAP_AUTH ? <LockIcon fontSize="inherit" titleAccess={t("keyStatusProtected")} />
                : caps & CAP_AUTH_SUPPORTED ? <LockOpenIcon fontSize="inherit" titleAccess={t("keyStatusNone")} />
                : null;
              return (
                <ListItemButton
                  key={target.targetId}
                  selected={selected}
                  disabled={dfuActive}
                  onClick={() => onSelect(target)}
                  role="radio"
                  aria-checked={selected}
                  sx={{
                    border: 1,
                    borderColor: selected ? "primary.main" : "divider",
                    borderRadius: 1,
                    gap: 1.5,
                    py: 1,
                  }}
                >
                  <Radio checked={selected} tabIndex={-1} size="small" sx={{ p: 0 }} slotProps={{ input: { "aria-hidden": true } }} />
                  <ListItemText
                    primary={<>{hexId(target.targetId)} {lock}</>}
                    secondary={
                      <>
                        {`${BOARD_NAMES[target.board] ? `${BOARD_NAMES[target.board]} · ` : ""}${PROFILE_LABEL[target.profile] ?? t("profileN", { n: target.profile })} · ${target.rssi} dBm${keyLabel ? " · " : ""}`}
                        {keyLabel && (
                          <Typography component="span" variant="body2" sx={{ color: keyLabel.color, fontWeight: 600, whiteSpace: "nowrap" }}>
                            {t(keyLabel.label)}
                          </Typography>
                        )}
                      </>
                    }
                    slotProps={{ primary: { sx: { fontFamily: "monospace", fontWeight: 600, "& svg": { verticalAlign: "text-bottom" } } } }}
                  />
                  <SignalStrength rssi={target.rssi} />
                </ListItemButton>
              );
            })}
          </List>
        )}
        {connected && keyRemoved && (
          <Alert severity="warning" action={<Button color="inherit" size="small" onClick={onManageKeys}>{t("keysTitle")}</Button>}>
            {t("keyForgetOffer", { id: hexId(current.targetId) })}
          </Alert>
        )}
        {connected && (
          <Button size="small" color="inherit" startIcon={<KeyIcon />} onClick={onManageKeys} disabled={dfuActive} sx={{ alignSelf: "flex-start" }}>
            {t("keysTitle")}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}
