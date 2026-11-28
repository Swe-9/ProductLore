import { SectionTabs } from '@/components/section-tabs'

export const WorkTabs = () => <SectionTabs tabs={[{ href: '/tasks', label: 'Board' }, { href: '/cycles', label: 'Cycles' }, { href: '/timeline', label: 'Roadmap' }]} />
export const KnowledgeTabs = ({ drafts }: { drafts?: number }) => <SectionTabs tabs={[{ href: '/library', label: 'Learnings' }, { href: '/briefs', label: 'Context briefs' }, { href: '/review', label: 'Review queue', count: drafts }]} />
