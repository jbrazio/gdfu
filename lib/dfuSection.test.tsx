import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DfuSection } from "@/components/DfuSection";
import { DfuFailure, errorText, type DfuProgress } from "./dfu";
import { MESSAGES } from "./i18n";

// tsx compiles JSX to React.createElement (tsconfig has "jsx": "preserve"); Next adds the import itself.
(globalThis as { React?: typeof React }).React = React;

const noop = (): void => {};
function render(progress: Partial<DfuProgress>): string {
  return renderToStaticMarkup(
    <DfuSection
      canStart
      active={false}
      progress={{
        phase: "failed", bleDeliveredBytes: 0, confirmedBytes: 0, imageBytes: 0, totalBytes: 0, validated: false,
        retrying: false, startSent: false, usedChallenge: null, bootloaderUpdate: false, expectBeacon: false, error: null,
        ...progress,
      }}
      sessionError={null} image={null} target={null} connected incompatibility={null}
      onStart={noop} onCancel={noop} onFlashAnother={noop} onManageKeys={noop}
    />,
  ).replaceAll("&#x27;", "'");
}

const warning = "The target's firmware may be erased. The target stays in bootloader mode, so you must flash firmware before you can use it again.";
const count = (html: string): number => html.split(warning).length - 1;

// A failure after START shows the error and the erase warning on the same screen.
const expired = new DfuFailure("errStartFailed", { reason: errorText(4) });
const failed = render({ startSent: true, error: expired });
assert.match(failed, /wrong or expired session/);
assert.equal(count(failed), 1, "failed after START");
// The image passed validation but the old bootloader came back.
assert.equal(count(render({ startSent: true, validated: true, error: new DfuFailure("errBootFallback") })), 1, "failed after FINISH");

// Nothing was erased: only the error.
const refused = render({ error: new DfuFailure("errStartFailed", { reason: errorText(16) }) });
assert.match(refused, /refused the key of this app/);
assert.equal(count(refused), 0, "START refused");

// The other states do not change.
assert.equal(count(render({ phase: "cancelled", startSent: true })), 1, "cancelled");
assert.equal(count(render({ phase: "success", startSent: true })), 0, "success");
assert.equal(count(render({ phase: "streaming", startSent: true })), 0, "streaming");

// The failed and cancelled states give the same warning in every language.
for (const [locale, messages] of Object.entries(MESSAGES)) {
  assert.ok(messages.dfuErased && messages.dfuCancelledErased.endsWith(messages.dfuErased), locale);
}
