/** Três pontinhos de "pensando". */
export default function ThinkingDots() {
  return <span aria-hidden="true" className="inline-flex items-center gap-1">{[0, 150, 300].map((delay) => <span key={delay} className="h-1.5 w-1.5 rounded-full bg-emerald-600 motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />)}</span>;
}
