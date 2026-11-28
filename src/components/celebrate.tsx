'use client'

/**
 * Lightweight, dependency-free celebration burst for moments that matter
 * (decision logged, learning published). Respects prefers-reduced-motion.
 */
export function celebrate(opts: { x?: number; y?: number; count?: number } = {}) {
  if (typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const colors = ['#f0643c', '#e23c7c', '#ffd34d', '#22b07d', '#f5a524', '#3b9eea']
  const x = opts.x ?? window.innerWidth / 2
  const y = opts.y ?? window.innerHeight * 0.35
  const root = document.createElement('div')
  root.setAttribute('aria-hidden', 'true')
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:100;overflow:hidden'
  const n = opts.count ?? 46
  for (let i = 0; i < n; i++) {
    const p = document.createElement('span')
    const angle = (Math.PI * 2 * i) / n + Math.random() * 0.5
    const dist = 140 + Math.random() * 220
    const size = 5 + Math.random() * 6
    p.style.cssText = [
      'position:absolute',
      `left:${x}px`,
      `top:${y}px`,
      `width:${size}px`,
      `height:${size * (Math.random() > 0.5 ? 1 : 0.45)}px`,
      `background:${colors[i % colors.length]}`,
      `border-radius:${Math.random() > 0.6 ? '50%' : '2px'}`,
      `--dx:${Math.cos(angle) * dist}px`,
      `--dy:${Math.sin(angle) * dist + 120}px`,
      `--rot:${Math.random() * 720 - 360}deg`,
      `animation:confetti-fall ${0.9 + Math.random() * 0.6}s cubic-bezier(.15,.7,.3,1) forwards`,
    ].join(';')
    root.appendChild(p)
  }
  document.body.appendChild(root)
  window.setTimeout(() => root.remove(), 1800)
}
