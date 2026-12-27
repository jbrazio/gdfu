/** Saves a small text file in a location that the user selects. */

import { Capacitor, registerPlugin } from "@capacitor/core";
import { AppError } from "@/lib/i18n";

/** Local plugin in android/app: the Android web view can neither download a blob nor share a file. */
const SaveFile = registerPlugin<{ save(options: { name: string; text: string }): Promise<{ saved: boolean }> }>("SaveFile");

type SavePicker = (options: { suggestedName: string }) => Promise<{
  createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }>;
}>;

/** "unconfirmed": the platform took the file but does not say if the user kept it, so ask the user. */
export async function saveTextFile(name: string, text: string): Promise<"saved" | "cancelled" | "unconfirmed"> {
  if (Capacitor.getPlatform() === "android") {
    return (await SaveFile.save({ name, text })).saved ? "saved" : "cancelled";
  }
  const file = new File([text], name, { type: "application/json" });
  try {
    if (Capacitor.getPlatform() === "ios") {
      if (!navigator.canShare?.({ files: [file] })) {
        throw new AppError("errNoFileSave");
      }
      await navigator.share({ files: [file] });
      return "unconfirmed";
    }
    const picker = (window as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
    if (picker) {
      const writable = await (await picker.call(window, { suggestedName: name })).createWritable();
      await writable.write(text);
      await writable.close();
      return "saved";
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return "cancelled";
    }
    throw error;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return "unconfirmed";
}
