import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "pt.meshcore.gdfu",
  appName: "GFSK DFU",
  webDir: "out",
  // Plugin call logs contain the device key in plain text.
  loggingBehavior: "none",
};

export default config;
