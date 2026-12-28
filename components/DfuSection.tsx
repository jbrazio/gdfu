"use client";

/** DFU card: readiness checklist, start/cancel, progress with time remaining, result. */

import CancelIcon from "@mui/icons-material/Cancel";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CloseIcon from "@mui/icons-material/Close";
import HelpOutlineIcon from "@mui/icons-material/HelpOutlineOutlined";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import SystemUpdateAltIcon from "@mui/icons-material/SystemUpdateAlt";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useEffect, useRef, useState } from "react";
import { CardTitle } from "@/components/CardTitle";
import { formatSize } from "@/components/StorageManager";
import type { DiscoveredTarget } from "@/lib/bluetooth";
import { resultMessages, type DfuProgress } from "@/lib/dfu";
import { splitFirmwareName, type FirmwareImage } from "@/lib/firmware";
import { AppError, useErrorText, useT, type MessageKey } from "@/lib/i18n";

const PHASE_LABEL: Record<DfuProgress["phase"], MessageKey> = {
  idle: "phaseIdle",
  selecting: "phaseSelecting",
  waiting: "phaseWaiting",
  starting: "phaseStarting",
  init: "phaseInit",
  streaming: "phaseStreaming",
  finishing: "phaseFinishing",
  verifying: "phaseVerifying",
  success: "phaseSuccess",
  unverified: "phaseUnverified",
  failed: "phaseFailed",
  cancelled: "phaseCancelled",
};

/** Errors that the user solves on the key screen, for example with an import. */
const KEY_ERRORS: MessageKey[] = ["errKeyMissing", "errNodeNoKey", "errWrongKey", "errNodeKeyDamaged", "errKeysUnreadable"];

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

/**
 * One of the two confirmations after the transfer: the image validated in flash (FINISH ACK),
 * and the target rebooted into it (beacon check).
 */
function Verification({ state, label }: { state: "ok" | "pending" | "failed" | "unknown"; label: string }): React.ReactElement {
  const icon =
    state === "ok" ? <CheckCircleIcon color="success" fontSize="small" />
    : state === "failed" ? <CancelIcon color="error" fontSize="small" />
    : state === "unknown" ? <HelpOutlineIcon color="warning" fontSize="small" />
    : <CircularProgress size={16} sx={{ m: "2px" }} />;
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minWidth: 0 }}>
      {icon}
      <Typography variant="body2" sx={{ color: state === "pending" ? "text.secondary" : "text.primary" }}>
        {label}
      </Typography>
    </Stack>
  );
}

/** Checklist row shown before an update can start. */
function Requirement({ done, label, value }: { done: boolean; label: string; value: string | null }): React.ReactElement {
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minWidth: 0 }}>
      {done ? <CheckCircleIcon color="primary" fontSize="small" /> : <RadioButtonUncheckedIcon color="disabled" fontSize="small" />}
      <Typography variant="body2" color="text.secondary" sx={{ width: 72, flexShrink: 0 }}>
        {label}
      </Typography>
      <Typography variant="body2" noWrap sx={{ fontWeight: done ? 600 : 400, color: done ? "text.primary" : "text.disabled" }}>
        {value ?? "—"}
      </Typography>
    </Stack>
  );
}

export function DfuSection({
  canStart,
  active,
  progress,
  sessionError,
  image,
  target,
  connected,
  incompatibility,
  onStart,
  onCancel,
  onFlashAnother,
  onManageKeys,
}: {
  canStart: boolean;
  active: boolean;
  progress: DfuProgress | null;
  sessionError: unknown;
  image: FirmwareImage | null;
  target: DiscoveredTarget | null;
  connected: boolean;
  incompatibility: string | null;
  onStart: () => void;
  onCancel: () => void;
  onFlashAnother: () => void;
  onManageKeys: () => void;
}): React.ReactElement {
  const t = useT();
  const errorText = useErrorText();
  // Click-to-end stopwatch; frozen at the final value once the run ends.
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [endedAt, setEndedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!active) {
      return;
    }
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [active]);

  // Freeze only on the active -> inactive transition; between click and the
  // first progress event `active` is still false and must not end the run.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) {
      setEndedAt(Date.now());
    }
    wasActive.current = active;
  }, [active]);

  const handleStart = (): void => {
    const t = Date.now();
    setStartedAt(t);
    setNow(t);
    setEndedAt(null);
    onStart();
  };
  const elapsedMs = startedAt === null ? 0 : Math.max(0, (endedAt ?? now) - startedAt);

  const total = progress?.totalBytes ?? image?.sizeBytes ?? 0;
  const imageConfirmed = progress?.imageBytes ?? 0;
  const pct = total > 0 ? Math.min(100, (imageConfirmed / total) * 100) : 0;

  const phase = progress?.phase ?? "idle";
  const failure = progress?.error ?? sessionError;
  const keyProblem = failure instanceof AppError && KEY_ERRORS.includes(failure.key);
  const finished = phase === "success" || phase === "unverified" || phase === "failed" || phase === "cancelled";
  const validating = phase === "finishing" || phase === "verifying";
  // From the session, not `image`: the user can select the next file while the result is on screen.
  const result = progress ? resultMessages(progress) : null;
  // Second confirmation, shown once the first (FINISH ACK) is in.
  const bootState =
    phase === "verifying" ? "pending"
    : phase === "success" ? "ok"
    : phase === "unverified" ? "unknown"
    : phase === "failed" ? "failed"
    : null;
  const etaMs = active && !validating && pct > 2 && startedAt !== null ? (elapsedMs * (100 - pct)) / pct : null;
  const firmware = image ? splitFirmwareName(image.name) : null;

  return (
    <Paper sx={{ p: 2 }} variant="outlined">
      <Stack spacing={2}>
        <CardTitle
          step={4}
          icon={<SystemUpdateAltIcon color="primary" />}
          title={t("updateTitle")}
          help={active ? t(PHASE_LABEL[phase]) : t("updateHelp")}
        />

        {!active && !finished && (
          <Stack spacing={1}>
            <Requirement done={connected} label={t("proxyTitle")} value={connected ? t("connected") : null} />
            <Requirement done={target !== null} label={t("targetLabel")} value={target ? `0x${target.targetId.toString(16).padStart(8, "0")}` : null} />
            <Requirement
              done={image !== null}
              label={t("firmwareTitle")}
              value={firmware ? [firmware.board, firmware.version].filter(Boolean).join(" ") : null}
            />
          </Stack>
        )}

        {incompatibility && !active && <Alert severity="warning">{incompatibility}</Alert>}

        {(active || phase === "success" || phase === "unverified") && (
          <Stack spacing={1}>
            <Stack direction="row" sx={{ alignItems: "baseline", justifyContent: "space-between" }}>
              <Typography variant="h4" component="p" sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                {Math.floor(pct)}%
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                {etaMs !== null ? t("remaining", { time: formatElapsed(etaMs) }) : startedAt !== null ? formatElapsed(elapsedMs) : null}
              </Typography>
            </Stack>
            <LinearProgress
              variant={pct > 0 && !validating ? "determinate" : "indeterminate"}
              value={pct}
              color={phase === "success" ? "success" : phase === "unverified" ? "warning" : "primary"}
              sx={{ height: 8, borderRadius: 4 }}
            />
            <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {t("dfuBytes", { confirmed: formatSize(imageConfirmed), total: formatSize(total) })}
            </Typography>
          </Stack>
        )}

        {(phase === "waiting" || phase === "starting") && (
          <Alert severity="info" icon={<CircularProgress size={20} />} role="status">
            {t(phase === "starting" ? "dfuStarting" : "dfuWaiting")}
          </Alert>
        )}
        {(progress?.retrying || (validating && !progress?.validated)) && (
          <Alert severity="info" icon={<CircularProgress size={20} />} role="status">
            {t(progress?.retrying ? "dfuRetrying" : "dfuValidating")}
          </Alert>
        )}
        {progress?.validated && bootState !== null && (
          <Stack spacing={1} role="status">
            <Verification state="ok" label={t("verifyFlashOk")} />
            <Verification
              state={bootState}
              label={
                bootState === "pending" ? t("verifyBootPending")
                : bootState === "ok" && result ? t(result.bootOk)
                : bootState === "unknown" ? t("verifyBootUnconfirmed")
                : t("verifyBootFailed", { reason: errorText(progress?.error ?? sessionError) })
              }
            />
          </Stack>
        )}
        {active && <Alert severity="info" icon={false}>{t("keepNear")}</Alert>}
        {phase === "success" && result && (
          <Alert severity="success">
            {t(result.success)} {startedAt !== null && t("tookTime", { time: formatElapsed(elapsedMs) })}
          </Alert>
        )}
        {phase === "unverified" && (
          <Alert severity="warning">
            {t(progress?.validated ? "dfuUnverifiedBootloader" : "dfuUnverifiedFinish")} {startedAt !== null && t("tookTime", { time: formatElapsed(elapsedMs) })}
          </Alert>
        )}
        {phase === "cancelled" && (
          <Alert severity={progress?.startSent ? "warning" : "info"}>
            {t(progress?.startSent ? "dfuCancelledErased" : "dfuCancelled")}
          </Alert>
        )}
        {(progress?.error ?? sessionError) != null && !progress?.validated && (
          <Alert
            severity="error"
            action={
              keyProblem && <Button color="inherit" size="small" onClick={onManageKeys}>{t("keysTitle")}</Button>
            }
          >
            {errorText(progress?.error ?? sessionError)}
          </Alert>
        )}
        {phase === "failed" && progress?.startSent && <Alert severity="warning">{t("dfuErased")}</Alert>}

        {active ? (
          <Button variant="outlined" color="error" size="large" fullWidth startIcon={<CloseIcon />} onClick={onCancel} disabled={validating}>
            {t("cancelUpdate")}
          </Button>
        ) : phase === "success" || phase === "unverified" ? (
          <Button variant="contained" size="large" fullWidth startIcon={<SystemUpdateAltIcon />} onClick={onFlashAnother}>
            {t("flashAnother")}
          </Button>
        ) : (
          <Button variant="contained" size="large" fullWidth startIcon={<SystemUpdateAltIcon />} onClick={handleStart} disabled={!canStart}>
            {phase === "failed" || phase === "cancelled" ? t("retryUpdate") : t("startUpdate")}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}
