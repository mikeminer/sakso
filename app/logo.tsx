// SPDX-License-Identifier: AGPL-3.0-only
export function SaksoMark({ size = 40 }: { size?: number }) {
  return (
    <svg
      className="mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="58" height="58" rx="3" stroke="currentColor" strokeWidth="2.5" />
      <path
        d="M41.5 17.5H27.2C21.6 17.5 18 21.1 18 26.2C18 31.3 21.6 34.2 27.2 34.2H36.8C42.4 34.2 46 37.1 46 42.2C46 47.3 42.4 50.5 36.8 50.5H22.5"
        stroke="currentColor"
        strokeWidth="5.2"
        strokeLinecap="butt"
        strokeLinejoin="miter"
      />
      <rect x="43.5" y="14.5" width="6" height="6" fill="#9A7340" />
    </svg>
  );
}
