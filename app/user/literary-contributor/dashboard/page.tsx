"use client";
import { useEffect } from 'react';
import { useAuth } from '@/app/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import UserDashboard from '@/app/components/dashboard/UserDashboard';
import { hasRoleAccess } from '@/app/lib/role-access';

export default function LiteraryContributorDashboardPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (authLoading) return; // wait for the session to be restored before redirecting
    if (!user) {
      router.push('/login');
      return;
    }
    if (!hasRoleAccess(user as any, 'literary')) {
      router.push('/');
    }
  }, [user, authLoading]);

  return <UserDashboard role="literary" />;
}
