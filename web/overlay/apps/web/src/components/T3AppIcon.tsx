import { T3Wordmark } from "./T3Wordmark";

/** Agent Remote: the neutral glyph in place of the upstream app icon. Same export, no upstream artwork. */
export function T3AppIcon(props: { readonly className?: string }) {
  return <T3Wordmark aria-hidden className={props.className} />;
}
