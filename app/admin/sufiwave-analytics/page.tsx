'use client';
import DashboardLayout from '@/app/components/layout/DashboardLayout';
import SufiWaveGlobalReach from '@/app/components/releases/SufiWaveGlobalReach';

export default function SufiWaveAnalyticsAdmin() {
  return <DashboardLayout><div className="mx-auto max-w-[1400px] px-4 pb-8"><h1 className="text-2xl font-semibold">SWLIE | Listening Intelligence</h1><SufiWaveGlobalReach admin /></div></DashboardLayout>;
}
