/** Names used by the main process, the preload and the packaging scripts. */
export const APP_NAME = "Agent Remote";
export const APP_SCHEME = "agent-remote";
export const APP_HOST = "app";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const RELEASES_URL = "https://github.com/CVLgithub/agent-remote-mac/releases";

/** Facts the preload needs synchronously; handed over through `additionalArguments`. */
export interface PreloadFacts {
  readonly platform: string;
  readonly locale: string | null;
  readonly languages: readonly string[];
  readonly appVersion: string;
}
export const PRELOAD_FACTS_ARGUMENT = "--agent-remote-facts=";
