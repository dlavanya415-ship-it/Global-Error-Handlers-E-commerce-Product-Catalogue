interface CategoryGlyphProps {
  category: string;
  compact?: boolean;
}

export function CategoryGlyph({category, compact = false}: CategoryGlyphProps) {
  const sizeClass = compact ? 'w-5 h-5' : 'w-12 h-12';

  switch (category) {
    case 'Audio & Acoustics':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={`${sizeClass} text-zinc-700`} aria-hidden="true">
          <rect x="8" y="6" width="32" height="36" rx="3" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="24" cy="17" r="4.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="24" cy="31" r="7.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="24" cy="31" r="2.2" fill="currentColor" />
        </svg>
      );
    case 'Precision Optics':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={`${sizeClass} text-zinc-700`} aria-hidden="true">
          <circle cx="24" cy="24" r="15" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="24" cy="24" r="9" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="24" cy="24" r="3.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M24 5v4M24 39v4M5 24h4M39 24h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'Industrial Lighting':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={`${sizeClass} text-zinc-700`} aria-hidden="true">
          <path d="M16 14h16l4 10H12l4-10Z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
          <path d="M24 6v8M18 32l-2 8M24 32v9M30 32l2 8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      );
    case 'Workstation Hardware':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={`${sizeClass} text-zinc-700`} aria-hidden="true">
          <rect x="6" y="10" width="36" height="24" rx="2.5" stroke="currentColor" strokeWidth="1.75" />
          <path d="M14 40h20M24 34v6M12 18h24M12 24h14" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 48 48" fill="none" className={`${sizeClass} text-zinc-700`} aria-hidden="true">
          <rect x="9" y="7" width="30" height="34" rx="2.5" stroke="currentColor" strokeWidth="1.75" />
          <rect x="14" y="13" width="20" height="9" rx="1" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="24" cy="31" r="5" stroke="currentColor" strokeWidth="1.75" />
          <path d="M24 31l3-3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      );
  }
}
