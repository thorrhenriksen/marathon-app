/** Chequered race flag, in currentColor — marks race sessions everywhere. */
export default function RaceFlag({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={`shrink-0 ${className}`} aria-label="Race" role="img">
      <path d="M3 1.5v13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M3.75 2.5h9.5v6.5h-9.5Z" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <path
        d="M3.75 2.5h2.4v2.2h-2.4ZM8.5 2.5h2.4v2.2H8.5ZM6.15 4.7h2.35v2.15H6.15ZM10.9 4.7h2.35v2.15H10.9ZM3.75 6.85h2.4V9h-2.4ZM8.5 6.85h2.4V9H8.5Z"
        fill="currentColor"
      />
    </svg>
  )
}
