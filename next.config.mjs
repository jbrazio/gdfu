import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { dependencies } = require("./package.json");
// Bumped by build.yml for every build; shown as YYYY.M.N+B, the same as the Android versionName.
const appVersion = require("./version.json");
const { packages } = require("./package-lock.json");

// Runtime dependencies with their licence, for the About dialog.
const credits = Object.keys(dependencies).map((name) => {
  const { license } = packages[`node_modules/${name}`];
  return { name, license };
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_RELEASE_VERSION: `${appVersion.version}+${appVersion.build}`, NEXT_PUBLIC_CREDITS: JSON.stringify(credits) },
  output: "export",
};

export default nextConfig;
