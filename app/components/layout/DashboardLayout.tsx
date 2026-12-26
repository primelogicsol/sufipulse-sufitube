"use client";

import { useAuth } from '../../contexts/AuthContext';
import {
  LayoutDashboard,
  Users,
  FileText,
  Mic,
  Music,
  BookOpen,
  Handshake,
  Calendar,
  LogOut,
  Shield,
  Activity,
  Building2,
  Globe,
  DollarSign,
  Bell,
  X,
  KeyRound,
  Mail,
  Server,
  BarChart2,
  Youtube,
  ShieldCheck,
  Settings,
  User as UserIcon,
  History,
  PenTool,
  MessageSquare,
  Music2,
  Network,
  Database,
  Sparkles,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  AdminNotification,
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
} from '../../lib/notifications';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

const ADMIN_ROLES = ['admin', 'administrator', 'super_admin', 'governance_admin'];
const CONTRIBUTOR_ROLES = ['writer', 'vocalist', 'producer', 'literary', 'studio'];

// ─── Navigation Definitions ───────────────────────────────────────────────────

const adminNavigation = [
  {
    title: 'Core',
    links: [
      { path: '/admin', label: 'Overview', icon: LayoutDashboard },
      { path: '/admin/users', label: 'Users', icon: Users },
    ],
  },
  {
    title: 'Stage 1 — Onboarding',
    links: [
      { path: '/admin/applications/writers',   label: 'Writers (Ahl-e-Qalam)',      icon: FileText },
      { path: '/admin/applications/vocalists', label: 'Vocalists (Ahl-e-Sada)',     icon: Mic },
      { path: '/admin/applications/radio-hosts', label: 'Radio Jockeys (Ahl-e-Sada-e-Aalam)', icon: Mic },
      { path: '/admin/applications/producers', label: 'Producers (Ahl-e-Naghma)',   icon: Music },
      { path: '/admin/applications/literary',  label: 'Literary (Ahl-e-Tahreer)',  icon: BookOpen },
      { path: '/admin/applications/studio',    label: 'Studios (Karkhana-e-Sada)', icon: Building2 },
      { path: '/admin/studio-access-codes',    label: 'Studio Access Codes',        icon: KeyRound },
    ],
  },
  {
    title: 'Stage 2 — Content',
    links: [
      { path: '/admin/kalams',                  label: 'Kalam Editorial Queue',       icon: BookOpen },
      { path: '/admin/sadas',                   label: 'Sadas (Ahl-e-Sada)',         icon: Mic },
      { path: '/admin/articles',                label: 'Articles (Ahl-e-Tahreer)',   icon: BookOpen },
      { path: '/admin/lyrics-requests',         label: 'Lyrics Requests',            icon: Mail },
      { path: '/admin/performance-assignments', label: 'Performance Assignments',    icon: Mic },
    ],
  },
  {
    title: 'Stage 3 — Production & Studio',
    links: [
      { path: '/admin/pipeline', label: 'Hybrid Studio Pipeline (New Releases)', icon: Sparkles },
      { path: '/admin/production-queue', label: 'Studio Production Queue', icon: FileText },
      { path: '/admin/distribution-queue', label: 'SUAAE Distribution Queue', icon: FileText },
      { path: '/admin/release-intelligence', label: 'Unified Release Intelligence', icon: FileText },
      { path: '/admin/distribution-storage', label: 'SUAAE Storage Intelligence', icon: FileText },
      { path: '/admin/studio-settings/private-production', label: 'Studio Audio Settings', icon: Settings },
      { path: '/admin/editorial/production-consideration', label: 'Production Consideration', icon: Activity },
      { path: '/admin/production-workflow', label: 'Production Workflow',     icon: Settings },
      { path: '/admin/session-requests',    label: 'Session Requests (Queue)',icon: Calendar },
      { path: '/admin/studio-sessions',     label: 'Studio Sessions (Active)',icon: Building2 },
      { path: '/admin/release-workflow',    label: 'Release Workflow',        icon: Globe },
      { path: '/admin/cms',                 label: 'CMS Dashboard',           icon: Globe },
      { path: '/admin/cms-releases',        label: 'CMS Releases',            icon: FileText },
        { path: '/admin/sufi-fm-programmes', label: 'Sufi FM Programme Scheduling', icon: Calendar },
        { path: '/admin/sufi-fm-broadcast', label: 'Sufi FM Broadcast Control', icon: Activity },
        { path: '/admin/sufi-fm-clearance', label: 'Sufi FM Licensing & Clearance', icon: ShieldCheck },
      { path: '/admin/youtube-release-candidates', label: 'YouTube Release Approvals', icon: Youtube },
      { path: '/admin/official-channels',   label: 'Official Channels Registry', icon: Globe },
      { path: '/admin/registries',          label: 'Master Registries',       icon: Settings },
      { path: '/admin/discovery-graph',     label: 'Discovery Graph',         icon: Network },
      { path: '/admin/discovery-performance', label: 'Discovery Performance', icon: BarChart2 },
      { path: '/admin/discovery-mission',   label: 'Discovery Mission Ops',   icon: Database },
      { path: '/admin/knowledge-registry',  label: 'Knowledge Registry',      icon: BookOpen },
    ],
  },
  {
    title: 'Stage 4 — Outreach & Finance',
    links: [
      { path: '/admin/song-adoptions',        label: 'Song Adoptions',         icon: Handshake },
      { path: '/admin/youtube-analytics',    label: 'YouTube Impressions',    icon: Youtube },
      { path: '/admin/sufiwave-analytics', label: 'SufiWave Listening Intelligence', icon: BarChart2 },
      { path: '/admin/google-ads',           label: 'Google Ads Campaigns',   icon: BarChart2 },
      { path: '/admin/partnerships',       label: 'Partnerships',            icon: Handshake },
      { path: '/admin/infrastructure',     label: 'Infrastructure Proposals', icon: Server },
      { path: '/admin/inquiries',          label: 'Inquiries & Messages',     icon: Mail },
      { path: '/admin/premiere-alerts', label: 'Premiere Alerts', icon: Bell },
      { path: '/admin/royalties',          label: 'Royalty Management',       icon: DollarSign },
    ],
  },
];

const writerNavigation = [
  {
    title: 'Ahl-e-Qalam',
    links: [
      { path: '/user/writer/dashboard', label: 'Writer Dashboard', icon: LayoutDashboard },
      { path: '/user/writer/dashboard?tab=submit', label: 'Submit New Kalam', icon: PenTool },
      { path: '/user/writer/dashboard?tab=history', label: 'My Submissions', icon: History },
    ],
  },
  {
    title: 'Account',
    links: [
      { path: '/user/inquiries', label: 'Inquiries & Messages', icon: Mail },
      { path: '/user/profile', label: 'My Profile', icon: UserIcon },
      { path: '/user/royalties', label: 'Royalties & Stats', icon: DollarSign },
    ],
  },
];

const vocalistNavigation = [
  {
    title: 'Ahl-e-Sada',
    links: [
      { path: '/user/vocalist/dashboard', label: 'Vocalist Dashboard', icon: LayoutDashboard },
      { path: '/user/vocalist/dashboard?tab=assignments', label: 'My Assignments', icon: Music },
      { path: '/user/vocalist/dashboard?tab=performances', label: 'Production History', icon: History },
    ],
  },
  {
    title: 'Account',
    links: [
      { path: '/user/inquiries', label: 'Inquiries & Messages', icon: Mail },
      { path: '/user/profile', label: 'My Profile', icon: UserIcon },
      { path: '/user/royalties', label: 'Royalties & Stats', icon: DollarSign },
    ],
  },
];

const producerNavigation = [
  {
    title: 'Ahl-e-Naghma',
    links: [
      { path: '/user/producer/dashboard', label: 'Producer Dashboard', icon: LayoutDashboard },
      { path: '/user/producer/dashboard?tab=assignments', label: 'Curated Assignments', icon: Music2 },
      { path: '/user/producer/dashboard?tab=performances', label: 'Production History', icon: History },
    ],
  },
  {
    title: 'Account',
    links: [
      { path: '/user/inquiries', label: 'Inquiries & Messages', icon: Mail },
      { path: '/user/profile', label: 'My Profile', icon: UserIcon },
      { path: '/user/royalties', label: 'Royalties & Stats', icon: DollarSign },
    ],
  },
];

const literaryNavigation = [
  {
    title: 'Ahl-e-Tahreer',
    links: [
      { path: '/user/literary-contributor/dashboard', label: 'Literary Dashboard', icon: LayoutDashboard },
    ],
  },
  {
    title: 'Account',
    links: [
      { path: '/user/inquiries', label: 'Inquiries & Messages', icon: Mail },
      { path: '/user/profile', label: 'My Profile', icon: UserIcon },
      { path: '/user/royalties', label: 'Royalties & Stats', icon: DollarSign },
    ],
  },
];

const studioNavigation = [
  {
    title: 'Karkhana-e-Sada',
    links: [
      { path: '/user/studio/dashboard', label: 'Studio Dashboard', icon: LayoutDashboard },
    ],
  },
  {
    title: 'Account',
    links: [
      { path: '/user/inquiries', label: 'Inquiries & Messages', icon: Mail },
      { path: '/user/profile', label: 'My Profile', icon: UserIcon },
      { path: '/user/royalties', label: 'Royalties & Stats', icon: DollarSign },
    ],
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const getNavigationForRole = (role: string) => {
  if (ADMIN_ROLES.includes(role)) return adminNavigation;
  if (role === 'writer') return writerNavigation;
  if (role === 'vocalist') return vocalistNavigation;
  if (role === 'producer') return producerNavigation;
  if (role === 'literary') return literaryNavigation;
  if (role === 'studio') return studioNavigation;
  // Fallback
  return [
    {
      title: 'Account',
      links: [
        { path: '/user/profile', label: 'My Profile', icon: UserIcon },
        { path: '/user/royalties', label: 'Royalties & Stats', icon: DollarSign },
      ],
    },
  ];
};

const getRoleLabel = (role: string) => {
  if (role === 'admin' || role === 'administrator') return 'Administrator';
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'governance_admin') return 'Governance Admin';
  if (role === 'writer') return 'Ahl-e-Qalam (Writer)';
  if (role === 'vocalist') return 'Ahl-e-Sada (Vocalist)';
  if (role === 'producer') return 'Ahl-e-Naghma (Producer)';
  if (role === 'literary') return 'Ahl-e-Tahreer (Literary)';
  if (role === 'studio') return 'Karkhana (Studio)';
  return 'Contributor';
};

// ─── Component ────────────────────────────────────────────────────────────────

const SIDEBAR_STORAGE_KEY = 'sufipulse_admin_sidebar_pref_v1';

export default function DashboardLayout({ children }: DashboardLayoutProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const [adminNotifications, setAdminNotifications] = useState<AdminNotification[]>([]);
  const [bellOpen, setBellOpen] = useState(false);
  const [profileApproved, setProfileApproved] = useState<boolean | null>(null);
  const [pendingYoutubeReleaseCount, setPendingYoutubeReleaseCount] = useState(0);
  const bellRef = useRef<HTMLDivElement>(null);

  // Responsive, collapsible & persisted sidebar state
  // null = follow viewport responsive default (>=1440 expanded, 1024-1439 64px rail, <1024 hidden drawer)
  const [sidebarPref, setSidebarPref] = useState<'expanded' | 'collapsed' | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(1440);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [railTooltip, setRailTooltip] = useState<{ label: string; section: string; badge?: number; top: number } | null>(null);
  const hamburgerBtnRef = useRef<HTMLButtonElement>(null);
  const drawerCloseBtnRef = useRef<HTMLButtonElement>(null);

  const navigationSections = [...getNavigationForRole(user?.role || ''), ...(user && !ADMIN_ROLES.includes(user.role) ? [{ title: 'Sufi FM', links: [{ path: '/user/radio-host/dashboard', label: 'RJ Applications & Dashboard', icon: Mic }] }] : [])];
  if(user && !ADMIN_ROLES.includes(user.role)) navigationSections.push({ title: 'Premiere Room', links: [{ path: '/user/premiere-alerts', label: 'My Premiere Alerts', icon: Bell }] });
  const navigationLinks = navigationSections.flatMap((section) => section.links);

  // Hydrate persisted desktop sidebar preference & track viewport tier without remounting children
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === 'expanded' || saved === 'collapsed') {
        setSidebarPref(saved);
      }
    } catch {}

    const updateWidth = () => {
      const w = window.innerWidth;
      setViewportWidth(w);
      if (w >= 1024) {
        setMobileNavOpen(false);
      }
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const isMobileViewport = viewportWidth < 1024;
  const isRailCollapsed =
    !isMobileViewport &&
    (sidebarPref === 'collapsed' || (sidebarPref === null && viewportWidth >= 1024 && viewportWidth < 1440));

  const handleToggleDesktopSidebar = () => {
    const next: 'expanded' | 'collapsed' = isRailCollapsed ? 'expanded' : 'collapsed';
    setSidebarPref(next);
    setRailTooltip(null);
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next);
    } catch {}
  };

  // Automatically close mobile overlay drawer whenever the active route changes
  useEffect(() => {
    setMobileNavOpen(false);
    setRailTooltip(null);
  }, [pathname]);

  // Accessible keyboard controls: Escape closes mobile drawer (returning focus), Ctrl+\ toggles desktop rail
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileNavOpen) {
        e.preventDefault();
        setMobileNavOpen(false);
        hamburgerBtnRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        if (window.innerWidth >= 1024) {
          handleToggleDesktopSidebar();
        } else {
          setMobileNavOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobileNavOpen, isRailCollapsed]);

  // Focus close button when mobile overlay drawer opens
  useEffect(() => {
    if (mobileNavOpen) {
      requestAnimationFrame(() => {
        drawerCloseBtnRef.current?.focus();
      });
    }
  }, [mobileNavOpen]);

  const loadAdminNotifications = () => {
    if (ADMIN_ROLES.includes(user?.role || '')) {
      setAdminNotifications(getAdminNotifications());
    }
  };

  useEffect(() => {
    if (user && ADMIN_ROLES.includes(user.role)) {
      loadAdminNotifications();
      const interval = setInterval(loadAdminNotifications, 30_000);
      return () => clearInterval(interval);
    }
  }, [user]);

  useEffect(() => {
    if (!user || !ADMIN_ROLES.includes(user.role)) {
      setPendingYoutubeReleaseCount(0);
      return;
    }

    let cancelled = false;
    const loadPendingYoutubeReleaseCount = async () => {
      try {
        const res = await fetch('/api/releases/youtube-candidates', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) {
          setPendingYoutubeReleaseCount(Math.max(0, Number(data?.count) || 0));
        }
      } catch (error) {
        console.warn('Failed to load pending YouTube release approvals:', error);
      }
    };

    loadPendingYoutubeReleaseCount();
    const interval = setInterval(loadPendingYoutubeReleaseCount, 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [user, pathname]);

  // General Contributor Approval Check
  useEffect(() => {
    if (!user || ADMIN_ROLES.includes(user.role)) {
      setProfileApproved(true);
      return;
    }

    const checkApproval = async () => {
      try {
        const endpoint = user.role === 'writer' ? '/api/writers' : 
                         user.role === 'vocalist' ? '/api/vocalists' :
                         user.role === 'producer' ? '/api/producers' : null;
        
        if (!endpoint) {
          setProfileApproved(true);
          return;
        }

        const res = await fetch(endpoint);
        if (!res.ok) {
          setProfileApproved(false);
          return;
        }
        const data = await res.json();
        const profile = Array.isArray(data) ? data.find((p: any) => p.user_id === user.id || p.email === user.email) : null;
        
        if (profile) {
          const isApproved = profile.profile_status === 'approved' || 
                            profile.profile_status === 'approved_as_writer' ||
                            profile.profile_status === 'approved_as_vocalist' ||
                            profile.profile_status === 'approved_as_producer';
          setProfileApproved(isApproved);
        } else {
          setProfileApproved(false);
        }
      } catch (err) {
        console.error('Approval check error:', err);
        setProfileApproved(false);
      }
    };

    checkApproval();
  }, [user]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const unreadCount = adminNotifications.filter(n => !n.read).length;

  const handleSignOut = async () => {
    logout();
    router.push('/');
  };

  // Restricted view for unapproved contributors
  const isContributorRoute = pathname?.startsWith('/user/writer/dashboard') || 
                            pathname?.startsWith('/user/vocalist/dashboard') ||
                            pathname?.startsWith('/user/producer/dashboard');
  
  if (user && (CONTRIBUTOR_ROLES.includes(user.role as any)) && profileApproved === false && isContributorRoute) {
    const roleType = user.role === 'writer' ? 'Ahl-e-Qalam' : 
                     user.role === 'vocalist' ? 'Ahl-e-Sada' : 
                     user.role === 'producer' ? 'Ahl-e-Naghma' :
                     user.role === 'literary' ? 'Ahl-e-Tahreer' :
                     user.role === 'studio' ? 'Karkhana-e-Sada' : 'Contributor';
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111] border border-amber-400/20 rounded-2xl p-8 text-center shadow-2xl">
          <div className="w-16 h-16 bg-amber-400/10 rounded-full flex items-center justify-center mx-auto mb-6">
            <ShieldCheck className="w-8 h-8 text-amber-400" />
          </div>
          <h2 className="text-xl font-bold text-white mb-4">Registry Admission Pending</h2>
          <p className="text-neutral-400 text-sm leading-relaxed mb-8">
            Your {roleType} profile is currently under institutional review. 
            Full dashboard access activates automatically upon formal authorization.
          </p>
          <div className="space-y-3">
            <Link href="/" className="block w-full py-3 bg-white/5 hover:bg-white/10 text-white text-sm font-medium rounded-lg transition-colors border border-white/10">
              Return to Website
            </Link>
            <button onClick={handleSignOut} className="block w-full py-3 text-neutral-500 hover:text-white text-sm transition-colors">
              Logout
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isActive = (path: string) => {
    if (!pathname) return false;
    // Handle query params in path
    const [purePath] = path.split('?');
    const dashboardPaths = ['/admin', '/user/writer/dashboard', '/user/vocalist/dashboard', '/user/producer/dashboard', '/user/literary-contributor/dashboard', '/user/studio/dashboard'];
    if (dashboardPaths.includes(purePath)) {
      return pathname === purePath;
    }
    return pathname === purePath || pathname.startsWith(`${purePath}/`);
  };

  // Automatically expand whichever navigation section contains the active route
  useEffect(() => {
    if (!pathname) return;
    const activeSection = navigationSections.find((sec) => sec.links.some((l) => isActive(l.path)));
    if (activeSection) {
      setCollapsedSections((prev) =>
        prev[activeSection.title] ? { ...prev, [activeSection.title]: false } : prev
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, user?.role]);

  const toggleSection = (title: string) => {
    setCollapsedSections((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  return (
    <div
      className="dashboard-container"
      data-sidebar-mode={sidebarPref ?? undefined}
      data-mobile-open={mobileNavOpen ? 'true' : 'false'}
    >
      {/* Mobile / Tablet Overlay Scrim (< 1024px) */}
      <div
        className="dashboard-sidebar-backdrop"
        aria-hidden="true"
        onClick={() => setMobileNavOpen(false)}
      />

      {/* Sidebar */}
      <aside
        id="dashboard-sidebar"
        aria-label="Administrative navigation"
        role={isMobileViewport && mobileNavOpen ? 'dialog' : undefined}
        aria-modal={isMobileViewport && mobileNavOpen ? true : undefined}
        className="dashboard-sidebar"
      >
        <div className="dashboard-sidebar-header flex flex-col gap-2.5 p-4 border-b border-[var(--dash-border)]">
          <div className="flex items-center justify-between gap-2 w-full">
            <Link
              href="/"
              title="Back to SufiPulse website"
              className="flex items-center gap-2.5 min-w-0 hover:opacity-80 transition-opacity"
            >
              <Image
                src="/sufipulse-logo-v5.png"
                alt="SufiPulse"
                width={36}
                height={36}
                className="rounded-lg shrink-0"
              />
              <span className="dashboard-rail-hide text-sm font-bold text-[var(--dash-text-primary)] leading-tight truncate">
                SufiPulse
              </span>
            </Link>

            {/* Desktop / Laptop Expand & Collapse Rail Button (>= 1024px) */}
            <button
              type="button"
              onClick={handleToggleDesktopSidebar}
              aria-expanded={!isRailCollapsed}
              aria-controls="dashboard-sidebar-nav"
              aria-label={isRailCollapsed ? 'Expand navigation sidebar (Ctrl+\\)' : 'Collapse navigation sidebar to icon rail (Ctrl+\\)'}
              title={isRailCollapsed ? 'Expand sidebar (Ctrl+\\)' : 'Collapse sidebar (Ctrl+\\)'}
              className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-[var(--dash-text-secondary)] hover:text-[var(--dash-accent)] hover:bg-white/5 border border-white/10 transition-colors shrink-0 focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)]"
            >
              {isRailCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>

            {/* Mobile / Tablet Drawer Close Button (< 1024px) */}
            <button
              ref={drawerCloseBtnRef}
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                hamburgerBtnRef.current?.focus();
              }}
              aria-label="Close navigation menu"
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-[var(--dash-text-secondary)] hover:text-white hover:bg-white/10 border border-white/10 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="dashboard-rail-hide flex items-center gap-2">
            {ADMIN_ROLES.includes(user?.role || '') ? (
              <Shield className="w-4 h-4 text-[var(--dash-accent)] shrink-0" />
            ) : (
              <UserIcon className="w-4 h-4 text-[var(--dash-accent)] shrink-0" />
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--dash-text-primary)] truncate">
                {ADMIN_ROLES.includes(user?.role || '') ? 'Portal Governance' : 'Contributor Hub'}
              </p>
              <p className="text-[10px] text-[var(--dash-text-muted)] uppercase tracking-wider font-bold truncate">
                {ADMIN_ROLES.includes(user?.role || '') ? 'Majlis-e-Intizamiya' : 'Institutional Registry'}
              </p>
            </div>
          </div>
        </div>

        <nav
          id="dashboard-sidebar-nav"
          className="dashboard-sidebar-nav py-3"
          onScroll={() => { if (railTooltip) setRailTooltip(null); }}
        >
          {navigationSections.map((section, secIdx) => {
            const hasActiveChild = section.links.some((l) => isActive(l.path));
            const sectionCollapsed = !isRailCollapsed && !isMobileViewport && Boolean(collapsedSections[section.title]) && !hasActiveChild;

            return (
              <div key={section.title} className="mb-3">
                {secIdx > 0 && <div className="dashboard-rail-divider" aria-hidden="true" />}
                <button
                  type="button"
                  onClick={() => toggleSection(section.title)}
                  aria-expanded={!sectionCollapsed}
                  className="dashboard-rail-hide w-full px-5 pb-1.5 pt-1 flex items-center justify-between text-left text-[10px] font-semibold uppercase tracking-wider text-[var(--dash-text-muted)] hover:text-[var(--dash-text-secondary)] transition-colors"
                >
                  <span className="truncate">{section.title}</span>
                  {sectionCollapsed ? (
                    <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                  ) : (
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                  )}
                </button>

                {!sectionCollapsed &&
                  section.links.map((link) => {
                    const Icon = link.icon;
                    const active = isActive(link.path);
                    const badgeCount =
                      link.path === '/admin/youtube-release-candidates' && pendingYoutubeReleaseCount > 0
                        ? pendingYoutubeReleaseCount
                        : 0;

                    const showTooltip = (el: HTMLElement) => {
                      if (!isRailCollapsed) return;
                      const rect = el.getBoundingClientRect();
                      setRailTooltip({
                        label: link.label,
                        section: section.title,
                        badge: badgeCount || undefined,
                        top: Math.round(rect.top + rect.height / 2),
                      });
                    };

                    return (
                      <Link
                        key={link.path}
                        href={link.path}
                        title={isRailCollapsed ? link.label : undefined}
                        aria-label={link.label}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          if (isMobileViewport) setMobileNavOpen(false);
                          setRailTooltip(null);
                        }}
                        onMouseEnter={(e) => showTooltip(e.currentTarget)}
                        onMouseLeave={() => setRailTooltip((prev) => (prev?.label === link.label ? null : prev))}
                        onFocus={(e) => showTooltip(e.currentTarget)}
                        onBlur={() => setRailTooltip((prev) => (prev?.label === link.label ? null : prev))}
                        className={`dashboard-sidebar-link ${active ? 'active' : ''}`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="dashboard-rail-hide truncate">{link.label}</span>
                        {badgeCount > 0 && (
                          <>
                            <span
                              className="dashboard-rail-hide ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-amber-400 text-black text-[10px] font-bold flex items-center justify-center shrink-0"
                              aria-label={`${badgeCount} pending YouTube release approvals`}
                            >
                              {badgeCount > 99 ? '99+' : badgeCount}
                            </span>
                            {isRailCollapsed && (
                              <span
                                className="absolute top-1.5 right-2.5 w-2 h-2 rounded-full bg-amber-400"
                                aria-hidden="true"
                              />
                            )}
                          </>
                        )}
                      </Link>
                    );
                  })}
              </div>
            );
          })}
        </nav>
      </aside>

      {/* Unclipped Floating Tooltip for 64px Icon Rail */}
      {isRailCollapsed && railTooltip && (
        <div
          role="tooltip"
          style={{ top: `${railTooltip.top}px`, left: '72px', transform: 'translateY(-50%)' }}
          className="fixed z-[60] pointer-events-none px-3 py-1.5 rounded-lg bg-[#0B1220] border border-amber-400/35 shadow-xl text-xs text-white whitespace-nowrap flex items-center gap-2"
        >
          <div>
            <div className="text-[9px] uppercase tracking-wider text-white/45 font-semibold leading-none mb-0.5">
              {railTooltip.section}
            </div>
            <div className="font-medium text-white">{railTooltip.label}</div>
          </div>
          {railTooltip.badge ? (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-black text-[10px] font-bold">
              {railTooltip.badge > 99 ? '99+' : railTooltip.badge}
            </span>
          ) : null}
        </div>
      )}

      {/* Main Content Area */}
      <div className="dashboard-main">
        {/* Header Bar */}
        <header className="dashboard-header">
          <div className="flex items-center gap-3 min-w-0">
            {/* Hamburger Menu Button (< 1024px Tablet & Mobile) */}
            <button
              ref={hamburgerBtnRef}
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-expanded={mobileNavOpen}
              aria-controls="dashboard-sidebar"
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/10 bg-white/5 text-[var(--dash-text-primary)] hover:border-[var(--dash-accent)] hover:text-[var(--dash-accent)] transition-colors shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Quick Desktop Sidebar Expand/Collapse Trigger in Header (>= 1024px) */}
            <button
              type="button"
              onClick={handleToggleDesktopSidebar}
              aria-expanded={!isRailCollapsed}
              aria-controls="dashboard-sidebar"
              aria-label={isRailCollapsed ? 'Expand navigation sidebar' : 'Collapse navigation sidebar'}
              title={isRailCollapsed ? 'Expand navigation sidebar (Ctrl+\\)' : 'Collapse navigation sidebar (Ctrl+\\)'}
              className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg border border-white/10 bg-white/[0.03] text-[var(--dash-text-secondary)] hover:text-[var(--dash-accent)] hover:border-amber-400/30 transition-colors shrink-0"
            >
              {isRailCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>

            <h2 className="text-sm font-semibold text-[var(--dash-text-primary)] truncate">
              {navigationLinks.find(link => isActive(link.path))?.label || 'Dashboard'}
            </h2>
          </div>

          <div className="flex items-center gap-3 sm:gap-5 shrink-0">
            {/* Admin Notification Bell */}
            {ADMIN_ROLES.includes(user?.role || '') && (
              <div ref={bellRef} className="relative">
                <button
                  onClick={() => { setBellOpen(prev => !prev); loadAdminNotifications(); }}
                  className="relative p-2 text-[var(--dash-text-secondary)] hover:text-[var(--dash-accent)] transition-colors"
                  aria-label="Notifications"
                >
                  <Bell className="w-5 h-5" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] bg-amber-400 text-black text-[10px] font-bold rounded-full flex items-center justify-center px-1">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div className="absolute right-0 top-full mt-2 w-80 bg-[#111111] border border-[#2a2a2a] rounded-xl shadow-2xl z-50 overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]">
                      <span className="text-sm font-semibold text-white">Inbox</span>
                      <div className="flex items-center gap-2">
                        {unreadCount > 0 && (
                          <button
                            onClick={() => { markAllAdminNotificationsRead(); loadAdminNotifications(); }}
                            className="text-xs text-amber-400 hover:text-amber-300 transition-colors"
                          >
                            Mark all read
                          </button>
                        )}
                        <button onClick={() => setBellOpen(false)} className="text-neutral-500 hover:text-neutral-300">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="max-h-80 overflow-y-auto">
                      {adminNotifications.length === 0 ? (
                        <p className="text-center text-neutral-500 text-sm py-8">No notifications</p>
                      ) : (
                        adminNotifications.slice(0, 20).map(n => (
                          <div
                            key={n.id}
                            onClick={() => { markAdminNotificationRead(n.id); loadAdminNotifications(); }}
                            className={`px-4 py-3 border-b border-[#1a1a1a] cursor-pointer hover:bg-[#1a1a1a] transition-colors ${
                              !n.read ? 'border-l-2 border-l-amber-400' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className={`text-sm font-medium ${n.read ? 'text-neutral-400' : 'text-white'}`}>{n.title}</p>
                              {!n.read && <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0 mt-1" />}
                            </div>
                            <p className="text-xs text-neutral-500 mt-0.5 line-clamp-2">{n.message}</p>
                            <div className="flex items-center justify-between mt-1">
                              <span className="text-[10px] text-neutral-600 capitalize">{n.from_role}{n.from_name ? ` · ${n.from_name}` : ''}</span>
                              <span className="text-[10px] text-neutral-600">{new Date(n.created_at).toLocaleDateString()}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="hidden sm:block text-right">
              <p className="text-sm font-medium text-[var(--dash-text-primary)] truncate max-w-[220px]">{user?.email}</p>
              <p className="text-[10px] text-[var(--dash-text-muted)] font-bold uppercase tracking-widest">{getRoleLabel(user?.role || '')}</p>
            </div>
            <button
              onClick={handleSignOut}
              aria-label="Logout"
              className="flex items-center gap-2 px-2.5 sm:px-3 py-2 text-sm text-[var(--dash-text-secondary)] hover:text-[var(--dash-accent)] transition-colors"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main className="dashboard-content">
          {children}
        </main>
      </div>
    </div>
  );
}
