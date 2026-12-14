import Link from 'next/link';
import RJWorkspace from '@/app/components/radio-hosts/RJWorkspace';
import DiwanActivationAlert from './DiwanActivationAlert';
import { Section } from '../../../components/layout/Section';
import { PageContainer } from '../../../components/layout/PageContainer';
import { Badge } from '../../../components/primitives/Badge';
import { Shield } from 'lucide-react';
export default function RadioHostApply() {
 return <Section background="midnight" spacing="spacious" className="min-h-screen">
 <PageContainer>
 <div className="max-w-4xl mx-auto text-center mb-12 sm:mb-16 min-w-0">
 <Badge variant="gold" className="mb-6 px-4 py-1.5 text-[10px] font-black tracking-[0.2em] sm:tracking-[0.3em]">Ahl-e-Awaaz Intake</Badge>
 <h1 className="!text-[1.6rem] sm:!text-4xl md:!text-6xl font-bold text-white mb-4 tracking-tight leading-tight">RJ Eligibility &amp; Consideration</h1>
 <p className="text-neutral-400 text-sm md:text-base max-w-2xl mx-auto leading-relaxed">Institutional broadcast intake for radio presenters seeking structured consideration within Sufi FM.</p>
 </div>
 <RJWorkspace />
 <DiwanActivationAlert />
 <div className="max-w-7xl mx-auto mt-20 pt-10 border-t border-white/5 flex flex-col md:flex-row items-center justify-between gap-8">
 <div className="flex items-center gap-4"><Shield className="w-5 h-5 text-amber-400"/><p className="text-xs text-neutral-400 uppercase tracking-widest">Governance Protocol</p></div>
 <Link href="/governance" className="inline-flex min-h-11 items-center text-xs !text-amber-400 hover:!text-white uppercase tracking-widest">View Governance Framework</Link>
 </div>
 </PageContainer>
 </Section>;
}
