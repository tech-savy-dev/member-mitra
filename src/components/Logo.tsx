type LogoProps = {
  className?: string;
};

// MemberMitra brand mark: rounded indigo gradient tile with a white "M".
// `aria-hidden` because the wordmark next to it carries the accessible name.
export default function Logo({ className = 'h-9 w-9' }: LogoProps) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={className}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="mitra-mark" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="60%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#4338ca" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="10" fill="url(#mitra-mark)" />
      <path
        d="M11 28V12L20 22L29 12V28"
        stroke="white"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
