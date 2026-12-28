import { ICONS, type IconName } from "./iconPaths";

/** Sized in rem, so that an icon grows with the text it stands by. */
export const Icon = ({ name, size = 24 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={`${size / 16}rem`} height={`${size / 16}rem`} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false">
    <path d={ICONS[name]} />
  </svg>
);
