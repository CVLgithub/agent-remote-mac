import type { SVGProps } from "react";

/** Agent Remote: a neutral prompt glyph in place of the upstream wordmark. Same export, no upstream artwork. */
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M5 6l6 6-6 6M13 18h6" />
    </svg>
  );
}
