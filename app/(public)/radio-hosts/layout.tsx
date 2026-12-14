import type { Metadata } from 'next';
export const metadata: Metadata = {
 title: 'Radio Jockeys (RJs) | Sufi FM',
 description: 'Radio Jockeys, broadcast responsibilities and institutional workflow at Sufi FM.',
};
export default function RadioHostsLayout({children}: {children: React.ReactNode}) {return <>{children}</>;}
