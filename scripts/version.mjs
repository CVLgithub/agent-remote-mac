// One place for the version scheme: the app has its own version, the bundled T3 Code release stays visible.
//   CFBundleShortVersionString  0.1.0          the app
//   CFBundleVersion             100.117        app 0.1.0, T3 Code 0.1.17 (major*10000 + minor*100 + patch each)
//   ZIP                         Agent-Remote-0.1.0-t3-0.1.17-macos10.15-x64.zip
function code(version, what) {
  const parts = /^v?(\d{1,2})\.(\d{1,2})\.(\d{1,2})$/.exec(version)?.slice(1).map(Number);
  if (!parts) throw new Error(`${what} must look like 1.2.3 (each part below 100), got "${version}".`);
  return parts[0] * 10_000 + parts[1] * 100 + parts[2];
}

export function versions(appVersion, upstreamTag) {
  const appCode = code(appVersion, "The app version");
  const t3Code = code(upstreamTag, "The T3 Code tag");
  const app = appVersion.replace(/^v/, "");
  const t3 = upstreamTag.replace(/^v/, "");
  return { app, t3, bundleVersion: `${appCode}.${t3Code}`, zip: `Agent-Remote-${app}-t3-${t3}-macos10.15-x64.zip` };
}
