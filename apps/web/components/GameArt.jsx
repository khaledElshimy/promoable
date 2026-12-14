// Inline SVG thumbnails from the Soft Studio handover. No external images.
export default function GameArt({ art }) {
  switch (art) {
    case 'wheel':
      return (
        <svg width="90" height="90" viewBox="0 0 90 90" aria-hidden="true">
          <circle cx="45" cy="45" r="40" fill="#FF7A6B" />
          <path d="M45 5v80M5 45h80M17 17l56 56M73 17L17 73" stroke="#fff" strokeWidth="3" />
          <circle cx="45" cy="45" r="9" fill="#fff" />
        </svg>
      );
    case 'scratch':
      return (
        <svg width="110" height="76" viewBox="0 0 110 76" aria-hidden="true">
          <rect width="110" height="76" rx="12" fill="#FFD36E" />
          <rect x="14" y="20" width="82" height="36" rx="8" fill="#C9C2D6" />
          <path d="M20 44q15-16 30 0t30-6" stroke="#fff" strokeWidth="8" fill="none" strokeLinecap="round" />
        </svg>
      );
    case 'gift':
      return (
        <svg width="84" height="84" viewBox="0 0 84 84" aria-hidden="true">
          <rect x="8" y="34" width="68" height="44" rx="8" fill="#7ED7C1" />
          <rect x="4" y="22" width="76" height="16" rx="6" fill="#5BC4AA" />
          <rect x="37" y="22" width="10" height="56" fill="#FF7A6B" />
          <path d="M42 22c-14-18-28-4-14 0M42 22c14-18 28-4 14 0" stroke="#FF7A6B" strokeWidth="5" fill="none" />
        </svg>
      );
    case 'flip':
      return (
        <svg width="110" height="80" viewBox="0 0 110 80" aria-hidden="true">
          <rect x="6" y="8" width="44" height="64" rx="8" fill="#B9A6FF" />
          <rect x="60" y="8" width="44" height="64" rx="8" fill="#fff" stroke="#B9A6FF" strokeWidth="3" />
          <path d="M82 28l5 10 11 1-8 7 3 11-11-6-11 6 3-11-8-7 11-1z" fill="#FFD36E" />
        </svg>
      );
    default:
      return null;
  }
}
