// Electron fuses and the integrity record of app.asar.
import { getRawHeader } from "@electron/asar";
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from "@electron/fuses";
import { createHash } from "node:crypto";

export const FUSES = {
  RunAsNode: false,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  GrantFileProtocolExtraPrivileges: false,
};

/** `electron` is the .app folder on macOS, the electron binary on Linux. Flip before signing. */
export const setFuses = (electron) =>
  flipFuses(electron, {
    version: FuseVersion.V1,
    ...Object.fromEntries(Object.entries(FUSES).map(([name, on]) => [FuseV1Options[name], on])),
  });

export async function checkFuses(electron) {
  const wire = await getCurrentFuseWire(electron);
  return Object.entries(FUSES)
    .filter(([name, on]) => wire[FuseV1Options[name]] !== (on ? FuseState.ENABLE : FuseState.DISABLE))
    .map(([name, on]) => `fuse ${name} is not ${on ? "on" : "off"}`);
}

/** The value of ElectronAsarIntegrity["Resources/app.asar"] in Info.plist. */
export const asarIntegrity = (archive) => ({
  algorithm: "SHA256",
  hash: createHash("sha256").update(getRawHeader(archive).headerString).digest("hex"),
});
