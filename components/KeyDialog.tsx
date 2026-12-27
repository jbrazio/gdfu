"use client";

/** Device keys: create, back up, import, export, forget, and the mesh commands for the node. */

import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useEffect, useRef, useState } from "react";
import { generateKey } from "@/lib/auth";
import { isNativeBleRuntime } from "@/lib/bluetooth";
import { AppError, useErrorText, useT } from "@/lib/i18n";
import {
  REMOVE_KEY_COMMAND,
  confirmNewKey,
  fingerprintText,
  formatKeyFile,
  hexId,
  keyStore,
  parseKeyFile,
  saveKeyBackup,
  setKeyCommand,
  toHex,
  type KeyMap,
} from "@/lib/keys";
import { saveTextFile } from "@/lib/saveFile";

/** A new key before its backup: fingerprint only. The mesh command needs a stored key. */
export function NewKeyPanel({
  targetId,
  newKey,
  busy,
  onSave,
}: {
  targetId: number;
  newKey: Uint8Array;
  busy: boolean;
  onSave: () => void;
}): React.ReactElement {
  const t = useT();
  return (
    <Stack spacing={1}>
      <Typography variant="body2" sx={{ fontFamily: "monospace", fontWeight: 600 }}>
        {hexId(targetId)} · {t("keyFingerprint", { fp: fingerprintText(newKey) })}
      </Typography>
      <Typography variant="body2">{t("keyBackupHelp")}</Typography>
      <Button variant="contained" onClick={onSave} disabled={busy}>
        {t("keySaveBackup")}
      </Button>
    </Stack>
  );
}

/** A key that is not in the store. A replacement stays a draft until the user confirms the node's reply. */
interface Draft {
  id: number;
  key: Uint8Array;
  replace: boolean;
  saved: boolean;
}

function CommandPanel({ help, command }: { help: string; command: string }): React.ReactElement {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <Stack spacing={1}>
      <Typography variant="body2">{help}</Typography>
      <Typography variant="body2">{t("keyCableHelp")}</Typography>
      <Typography variant="body2">{t("keyCableOnly")}</Typography>
      <Box sx={{ fontFamily: "monospace", fontSize: 13, p: 1, borderRadius: 1, bgcolor: "action.hover", wordBreak: "break-all", userSelect: "all" }}>
        {command}
      </Box>
      <Button
        variant="outlined"
        onClick={() => void navigator.clipboard?.writeText(command).then(() => setCopied(true), () => setCopied(false))}
      >
        {t(copied ? "keyCopied" : "keyCopy")}
      </Button>
    </Stack>
  );
}

export function KeyDialog({
  open,
  targetId,
  keyMissing,
  keys,
  storeError,
  onChanged,
  onClose,
}: {
  open: boolean;
  /** Selected target, if any; the only one a key can be created for. */
  targetId: number | null;
  keyMissing: boolean;
  keys: KeyMap;
  /** Why the store cannot be read, or null. With an error, `keys` says nothing about the stored keys. */
  storeError: unknown;
  onChanged: () => Promise<void>;
  onClose: () => void;
}): React.ReactElement {
  const t = useT();
  const errorText = useErrorText();
  const unreadable = storeError !== null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [command, setCommand] = useState<{ id: number; remove: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // A key that was not saved must not survive the dialog or a change of target.
  useEffect(() => {
    setDraft(null);
    setCommand(null);
    setError(null);
    setNotice(null);
  }, [open, targetId]);

  const run = async (task: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await task();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };

  const save = async (name: string, text: string): Promise<boolean> => {
    const result = await saveTextFile(name, text);
    return result === "saved" || (result === "unconfirmed" && window.confirm(t("keyBackupConfirm", { name })));
  };

  const saveDraft = ({ id, key, replace }: Draft): Promise<void> =>
    run(async () => {
      if (replace) {
        if (await saveKeyBackup(id, key, save)) {
          setDraft({ id, key, replace, saved: true });
        }
        return;
      }
      if (await confirmNewKey(keyStore, id, key, save)) {
        await onChanged();
        setDraft(null);
        setCommand({ id, remove: false });
      }
    });

  const newDraft = (id: number, replace: boolean): void => {
    setCommand(null);
    setDraft({ id, key: generateKey(), replace, saved: false });
  };

  const showCommand = (id: number, remove: boolean): void => {
    setDraft(null);
    setCommand({ id, remove });
  };

  const importFile = (file: File): Promise<void> =>
    run(async () => {
      const imported = parseKeyFile(await file.text());
      if (imported.size === 0) {
        throw new AppError("errKeyFile");
      }
      const stored = await keyStore.list();
      const changed = [...imported].filter(([id, key]) => stored.has(id) && toHex(stored.get(id)!) !== toHex(key));
      const ids = changed.map(([id]) => hexId(id)).join(", ");
      if (changed.length > 0 && !window.confirm(t("keysReplaceConfirm", { ids }))) {
        return;
      }
      await keyStore.merge(imported);
      await onChanged();
      setNotice(t("keysImported", { count: imported.size }));
    });

  const forget = (id: number): Promise<void> =>
    run(async () => {
      if (window.confirm(t("keyForgetConfirm", { id: hexId(id) }))) {
        await keyStore.remove(id);
        await onChanged();
        setCommand(null);
      }
    });

  const reset = (): Promise<void> =>
    run(async () => {
      if (window.confirm(t("keysResetConfirm"))) {
        await keyStore.reset();
        await onChanged();
      }
    });

  const storedKey = command ? keys.get(command.id) : undefined;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="keys-title">
      <DialogTitle id="keys-title">{t("keysTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">{t("keysHelp")}</Typography>
          {!isNativeBleRuntime() && <Alert severity="warning">{t("keysBrowserWarning")}</Alert>}
          {targetId !== null && keyMissing && !keys.has(targetId) && (
            <Alert severity="info">{t("keyMissingHelp", { id: hexId(targetId) })} {t("keyCableOnly")}</Alert>
          )}

          {unreadable && (
            <Alert
              severity="error"
              action={<Button color="inherit" size="small" disabled={busy} onClick={() => void reset()}>{t("keysReset")}</Button>}
            >
              {errorText(storeError)}
            </Alert>
          )}
          {!unreadable && targetId !== null && !keys.has(targetId) && !draft && (
            <Button variant="contained" disabled={busy} onClick={() => newDraft(targetId, false)}>
              {t("keyCreate", { id: hexId(targetId) })}
            </Button>
          )}
          {draft && !draft.saved && (
            <NewKeyPanel targetId={draft.id} newKey={draft.key} busy={busy} onSave={() => void saveDraft(draft)} />
          )}
          {draft && draft.replace && draft.saved && (
            <>
              <CommandPanel
                help={t("keyCommandSetHelp", { id: hexId(draft.id), fp: fingerprintText(draft.key) })}
                command={setKeyCommand(draft.key)}
              />
              <Alert severity="warning">{t("keyReplaceHelp", { fp: fingerprintText(draft.key) })}</Alert>
              <Button
                variant="contained"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await keyStore.set(draft.id, draft.key);
                    await onChanged();
                    setDraft(null);
                  })
                }
              >
                {t("keyReplaceConfirm", { fp: fingerprintText(draft.key) })}
              </Button>
            </>
          )}
          {command && storedKey && (
            <CommandPanel
              key={`${command.id}-${command.remove}`}
              help={t(command.remove ? "keyCommandRemoveHelp" : "keyCommandSetHelp", {
                id: hexId(command.id),
                fp: fingerprintText(storedKey),
              })}
              command={command.remove ? REMOVE_KEY_COMMAND : setKeyCommand(storedKey)}
            />
          )}

          <Typography variant="subtitle2">{t("keysStored")}</Typography>
          {!unreadable && keys.size === 0 && <Typography variant="body2" color="text.secondary">{t("keysNone")}</Typography>}
          {[...keys].map(([id, key]) => (
            <Box key={id} sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1 }}>
              <Typography variant="body2" sx={{ fontFamily: "monospace", fontWeight: 600 }}>{hexId(id)}</Typography>
              <Typography variant="caption" color="text.secondary">{t("keyFingerprint", { fp: fingerprintText(key) })}</Typography>
              <Stack direction="row" sx={{ flexWrap: "wrap" }}>
                <Button size="small" disabled={busy} onClick={() => showCommand(id, false)}>{t("keyShowCommand")}</Button>
                <Button size="small" disabled={busy} onClick={() => newDraft(id, true)}>{t("keyReplace")}</Button>
                <Button size="small" disabled={busy} onClick={() => showCommand(id, true)}>{t("keyRemoveProtection")}</Button>
                <Button size="small" color="error" disabled={busy} onClick={() => void forget(id)}>{t("keyForget")}</Button>
              </Stack>
            </Box>
          ))}
          {notice && <Alert severity="success">{notice}</Alert>}
          {error != null && <Alert severity="error">{errorText(error)}</Alert>}
        </Stack>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void importFile(file);
          }}
        />
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        <Button disabled={busy || unreadable} onClick={() => fileInput.current?.click()}>{t("keysImport")}</Button>
        <Button disabled={busy || keys.size === 0} onClick={() => void run(async () => void (await saveTextFile("gdfu-keys.json", formatKeyFile(keys))))}>
          {t("keysExport")}
        </Button>
        <Button onClick={onClose}>{t("close")}</Button>
      </DialogActions>
    </Dialog>
  );
}
