import { BookOpen, GitBranch, Quote, ShieldCheck, Sparkles, Target } from 'lucide-react'
import { Logo } from '@/components/sidebar'

/** A small stack of "sticker" cards that shows what the app does at a glance. */
function Preview() {
  return (
    <div className="relative mx-auto w-full max-w-md">
      {/* back card: assumption at risk */}
      <div className="absolute -right-4 -top-8 w-56 rotate-6 rounded-2xl border-2 border-[#2b1d17] bg-[#ffe9a8] p-3 text-[12px] text-[#4a3410] shadow-[4px_4px_0_#2b1d17] animate-float [--tilt:6deg]">
        <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wider text-[10px]">
          <Target className="size-3.5" /> At risk
        </span>
        <p className="mt-1 leading-snug">“Enterprise buyers prefer usage-based billing”</p>
      </div>
      {/* main card: a cited answer */}
      <div className="relative -rotate-2 rounded-2xl border-2 border-[#2b1d17] bg-white p-4 text-[13px] text-[#2b1d17] shadow-[6px_6px_0_#2b1d17]">
        <div className="flex items-center gap-2 rounded-xl bg-[#fff1e6] px-3 py-2 text-sm">
          <Sparkles className="size-4 text-[#e0532e]" />
          <span className="font-medium">Why did we move to usage-based pricing?</span>
        </div>
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-[#8a6a5a]">Answer</span>
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">High confidence · 84%</span>
        </div>
        <p className="mt-1.5 leading-relaxed">
          Seat sharing was hiding real demand, and 41% of churned accounts cited paying for unused seats.
          <span className="ml-1 inline-grid h-4 min-w-4 place-items-center rounded bg-[#ffe0d2] px-1 font-mono text-[9px] font-bold text-[#b33d1c]">1</span>
          <span className="ml-0.5 inline-grid h-4 min-w-4 place-items-center rounded bg-[#ffe0d2] px-1 font-mono text-[9px] font-bold text-[#b33d1c]">2</span>
        </p>
        <div className="mt-2.5 flex gap-2 rounded-lg border border-dashed border-[#e7cdbd] bg-[#fffaf5] p-2 text-[11.5px] text-[#6b4f43]">
          <Quote className="mt-0.5 size-3 shrink-0 text-[#e0532e]" />
          <span>“We decided to go with usage-based pricing because seat sharing was hiding real demand…”</span>
        </div>
      </div>
      {/* front chip: linked decisions */}
      <div className="absolute -bottom-6 -left-5 rotate-[-5deg] rounded-full border-2 border-[#2b1d17] bg-[#c9f2dc] px-3.5 py-1.5 text-[12px] font-bold text-[#14532d] shadow-[3px_3px_0_#2b1d17] animate-float [--tilt:-5deg] [animation-delay:1.5s]">
        <GitBranch className="mr-1 inline size-3.5" /> 3 decisions linked
      </div>
    </div>
  )
}

const POINTS = [
  { icon: Sparkles, bg: 'bg-[#ffe0d2]', fg: 'text-[#b33d1c]', title: 'Ask why, get receipts', text: 'Answers from Slack, Drive and Jira, each with a quote. No evidence? It says so.' },
  { icon: Target, bg: 'bg-[#ffe9a8]', fg: 'text-[#7a5300]', title: 'Assumptions that age', text: 'A watcher flags when new data contradicts what your team is betting on.' },
  { icon: BookOpen, bg: 'bg-[#e9dcff]', fg: 'text-[#5b2bb5]', title: 'Lessons that stick', text: 'AI drafts retros and briefs. A person approves them before anyone else sees them.' },
]

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="bg-paper flex min-h-screen flex-col px-6 py-6 sm:px-10 lg:px-14">
        <Logo />
        <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center py-12">
          <div className="animate-fade-up">{children}</div>
        </main>
        <p className="text-center text-xs text-muted-foreground lg:text-left">© {new Date().getFullYear()} Productlore · Runs on your machine. Your data stays in your workspace.</p>
      </div>
      <div
        className="sticky top-0 hidden h-screen overflow-hidden lg:flex lg:flex-col lg:justify-center lg:gap-14 lg:px-14 xl:px-20"
        style={{ background: 'linear-gradient(150deg, #ff8a4c 0%, #f0643c 38%, #e23c7c 100%)' }}
      >
        <div className="pointer-events-none absolute inset-0 opacity-[0.18]" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1.2px, transparent 0)', backgroundSize: '22px 22px' }} />
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-[#ffd34d]/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -left-20 size-96 rounded-full bg-[#ff4f8b]/30 blur-3xl" />
        <div className="relative max-w-lg text-white">
          <h2 className="font-display text-[2.6rem] font-bold leading-[1.05] tracking-tight">
            Every product has a story.
            <br />
            <span className="relative inline-block">
              Keep the <span className="italic">why</span>.
              <svg className="absolute -bottom-2 left-0 h-3 w-full text-[#ffd34d]" viewBox="0 0 200 12" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" aria-hidden>
                <path d="M3 8c40-6 80-6 120-2s50 3 74-2" />
              </svg>
            </span>
          </h2>
          <ul className="mt-8 grid gap-3">
            {POINTS.map((p) => (
              <li key={p.title} className="flex items-start gap-3 rounded-2xl bg-white/12 p-3 backdrop-blur-sm">
                <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${p.bg} ${p.fg}`}>
                  <p.icon className="size-[18px]" />
                </span>
                <span>
                  <span className="block font-display text-[15px] font-bold">{p.title}</span>
                  <span className="block text-[13.5px] leading-snug text-white/85">{p.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative px-4">
          <Preview />
        </div>
        <p className="relative flex items-center gap-2 text-xs text-white/80">
          <ShieldCheck className="size-4" /> Each team&apos;s data is kept separate, and every document is checked for hidden instructions before the AI reads it.
        </p>
      </div>
    </div>
  )
}
