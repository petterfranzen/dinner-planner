/** A plate with a moon of a bite taken by the evening. */
export const Mark = () => (
  <svg className="mark" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
    <circle cx="20" cy="20" r="19" fill="#4a1f3d" />
    <circle cx="20" cy="20" r="13.5" fill="#fffcf5" />
    <path d="M20 10.5a9.5 9.5 0 1 0 9.5 9.5 7.4 7.4 0 0 1-9.5-9.5Z" fill="#e9694a" />
  </svg>
);

export const Wordmark = () => (
  <span className="wordmark">
    <Mark />
    Dinner planner
  </span>
);
