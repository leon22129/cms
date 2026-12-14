import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  BriefcaseBusiness,
  CalendarDays,
  ChevronRight,
  LayoutDashboard,
  LoaderCircle,
  ListChecks,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  MessagesSquare,
  Search,
  Settings,
  Users,
  UsersRound,
  X,
  Sprout,
  ContactRound,
  ChartNoAxesCombined,
  FileText,
  ListPlus,
  Wallet,
  Laptop,
} from 'lucide-react';
import { formatInZone } from '../shared/time';
import { api } from './api';
import { useAuth, useToast, useTimeZone } from './hooks';
import { Avatar, ErrorState, Loading, Logo } from './components';
import { labels } from '../shared/types';
import { DashboardPage } from './pages/Dashboard';
import { CandidatesPage } from './pages/Candidates';
import { CalendarPage } from './pages/Calendar';
import { ReportsPage, ReportsSettingsPage } from './pages/Reports';
import { InterviewsPage } from './pages/Interviews';
import { JobsPage } from './pages/Jobs';
import { AssetsPage } from './pages/Assets';
import { ProfilesPage, ProfileDetailPage } from './pages/Profiles';
import { BidsPage, AnalyticsPage } from './pages/Bids';
import { AnalyticsDetailPage } from './pages/AnalyticsDetail';
import { FinancialPage } from './pages/Financial';
import { UsersPage, SettingsPage } from './pages/Users';
import { InterviewStepsPage } from './pages/InterviewSteps';
import { ThemeControl } from './Theme';
import { Notifications } from './Notifications';
import { StickyNotes } from './StickyNotes';

import { Login } from './pages/Login';

const nav = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/candidates', label: 'Candidates', icon: UsersRound },
  { to: '/interviews', label: 'Interviews', icon: MessagesSquare },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/jobs', label: 'Jobs', icon: BriefcaseBusiness },
  { to: '/assets', label: 'Assets', icon: Laptop },
  { to: '/profiles', label: 'Profiles', icon: ContactRound },
  { to: '/bids', label: 'Bids', icon: ListPlus },
  { to: '/financial', label: 'Financial', icon: Wallet },
];
const sidebarStorageKey = 'workspace.sidebar-collapsed';
function Shell() {
  const { user, reload } = useAuth();
  const timeZone = useTimeZone();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobile, setMobile] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(sidebarStorageKey) === 'true';
    } catch {
      return false;
    }
  });
  const menuButton = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const LogoutIcon = loggingOut ? LoaderCircle : LogOut;
  const SidebarToggleIcon = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose;
  const sidebarToggleLabel = sidebarCollapsed ? 'Expand sidebar' : 'Minimize sidebar';
  const canManageUsers = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
  const canManageAssets = canManageUsers || user?.isAssetManager === true;
  useEffect(() => {
    try {
      localStorage.setItem(sidebarStorageKey, String(sidebarCollapsed));
    } catch {
      // The toggle still works when browser storage is unavailable.
    }
  }, [sidebarCollapsed]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 761px)');
    const closeOnDesktop = () => {
      if (desktop.matches) setMobile(false);
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);
  useEffect(() => {
    if (!mobile) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobile(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener('keydown', dismiss);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', dismiss);
    };
  }, [mobile]);
  const title =
    [
      ...nav,
      { to: '/users', label: 'Members' },
      { to: '/settings', label: 'Settings' },
      { to: '/reports/settings', label: 'Report settings' },
      { to: '/interview-steps', label: 'Interview steps' },
      { to: '/analytics', label: 'Analytics' },
    ].find(
      (n) =>
        n.to === location.pathname ||
        (n.to === '/profiles' && location.pathname.startsWith('/profiles/')) ||
        (n.to === '/analytics' && location.pathname.startsWith('/analytics/')),
    )?.label || 'Workspace';
  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api('/auth/logout', { method: 'POST' });
      await reload();
      navigate('/');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoggingOut(false);
    }
  }
  return (
    <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      {mobile && <div className="sidebar-scrim" onClick={() => setMobile(false)} />}
      <aside
        id="main-navigation"
        className={`sidebar ${mobile ? 'is-open' : ''}`}
        aria-label="Main navigation"
      >
        <div className="sidebar-header">
          <Link
            to="/"
            className="brand-link"
            aria-label="Workspace home"
            title="Workspace home"
            onClick={() => setMobile(false)}
          >
            <Logo />
          </Link>
          <button
            className="mobile-close icon-button"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          >
            <X size={20} />
          </button>
        </div>
        <div className="sidebar-content">
          <span className="nav-label">MANAGEMENT</span>
          <nav>
            {nav
              .filter(({ to }) => to !== '/assets' || canManageAssets)
              .map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'}
                  aria-label={label}
                  title={label}
                  onClick={() => setMobile(false)}
                >
                  <Icon size={19} aria-hidden="true" />
                  <span>{label}</span>
                  {to === '/candidates' && <span className="nav-dot" />}
                </NavLink>
              ))}
          </nav>
          <span className="nav-label team-nav">
            {canManageUsers ? 'TEAM & ACCOUNT' : 'ACCOUNT'}
          </span>
          <nav>
            {canManageUsers && (
              <NavLink
                to="/users"
                aria-label="Members"
                title="Members"
                onClick={() => setMobile(false)}
              >
                <Users size={19} aria-hidden="true" />
                <span>Members</span>
              </NavLink>
            )}
            {user!.role === 'SUPER_ADMIN' && (
              <NavLink
                to="/analytics"
                aria-label="Analytics"
                title="Analytics"
                onClick={() => setMobile(false)}
              >
                <ChartNoAxesCombined size={19} aria-hidden="true" />
                <span>Analytics</span>
              </NavLink>
            )}
            {user!.isDefaultSuperAdmin && (
              <NavLink
                to="/interview-steps"
                aria-label="Interview steps"
                title="Interview steps"
                onClick={() => setMobile(false)}
              >
                <ListChecks size={19} aria-hidden="true" />
                <span>Interview steps</span>
              </NavLink>
            )}
            <NavLink
              to="/settings"
              aria-label="Settings"
              title="Settings"
              onClick={() => setMobile(false)}
            >
              <Settings size={19} aria-hidden="true" />
              <span>Settings</span>
            </NavLink>
          </nav>
        </div>
        <div className="sidebar-actions">
          <div className="sidebar-profile" title={`${user!.name} · ${labels[user!.role]}`}>
            <Avatar name={user!.name} photo={user!.avatar} size="small" />
            <div>
              <strong>{user!.name}</strong>
              <small>{labels[user!.role]}</small>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary sidebar-logout"
            disabled={loggingOut}
            aria-busy={loggingOut}
            aria-label={loggingOut ? 'Logging out' : 'Log out'}
            title={loggingOut ? 'Logging out' : 'Log out'}
            onClick={() => void logout()}
          >
            <LogoutIcon size={18} className={loggingOut ? 'spin' : undefined} aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-inner">
            <div className="breadcrumbs">
              <button
                type="button"
                className="icon-button sidebar-toggle"
                aria-label={sidebarToggleLabel}
                title={sidebarToggleLabel}
                aria-controls="main-navigation"
                aria-expanded={!sidebarCollapsed}
                onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              >
                <SidebarToggleIcon size={20} aria-hidden="true" />
              </button>
              <button
                ref={menuButton}
                type="button"
                className="icon-button mobile-menu"
                aria-label="Open navigation"
                aria-controls="main-navigation"
                aria-expanded={mobile}
                onClick={() => setMobile(true)}
              >
                <Menu size={21} />
              </button>
              <span>Workspace</span>
              <ChevronRight size={13} />
              <strong>{title}</strong>
            </div>
            <div className="topbar-right">
              <form
                className="global-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  navigate(`/candidates?q=${encodeURIComponent(search)}`);
                  setSearch('');
                }}
              >
                <Search size={16} />
                <input
                  aria-label="Search candidates globally"
                  placeholder="Search candidates…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </form>
              <span className="topbar-date">
                {formatInZone(new Date(), timeZone, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                })}
              </span>
              <ThemeControl />
              <Notifications key={user!.id} />
              <Link to="/settings" className="topbar-account" aria-label="Account settings">
                <Avatar name={user!.name} photo={user!.avatar} size="small" />
              </Link>
              <button
                type="button"
                className="btn btn-secondary logout-button"
                disabled={loggingOut}
                aria-busy={loggingOut}
                aria-label={loggingOut ? 'Logging out' : undefined}
                onClick={() => void logout()}
              >
                <LogoutIcon
                  size={18}
                  className={loggingOut ? 'spin' : undefined}
                  aria-hidden="true"
                />
                <span>Log out</span>
              </button>
            </div>
          </div>
        </header>
        <main className="main-content">
          <div id="daily-reminder-slot" />
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/candidates" element={<CandidatesPage />} />
            <Route path="/interviews" element={<InterviewsPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route
              path="/reports/settings"
              element={canManageUsers ? <ReportsSettingsPage /> : <Navigate to="/reports" replace />}
            />
            <Route path="/jobs" element={<JobsPage />} />
            <Route
              path="/assets"
              element={canManageAssets ? <AssetsPage /> : <Navigate to="/" replace />}
            />
            <Route path="/profiles" element={<ProfilesPage />} />
            <Route path="/profiles/:id" element={<ProfileDetailPage />} />
            <Route path="/bids" element={<BidsPage />} />
            <Route path="/financial" element={<FinancialPage />} />
            <Route
              path="/analytics"
              element={
                user!.role === 'SUPER_ADMIN' ? <AnalyticsPage /> : <Navigate to="/bids" replace />
              }
            />
            <Route
              path="/analytics/:ownerId"
              element={
                user!.role === 'SUPER_ADMIN' ? (
                  <AnalyticsDetailPage />
                ) : (
                  <Navigate to="/bids" replace />
                )
              }
            />
            <Route
              path="/users"
              element={canManageUsers ? <UsersPage /> : <Navigate to="/" replace />}
            />
            <Route path="/settings" element={<SettingsPage />} />
            <Route
              path="/interview-steps"
              element={
                user!.isDefaultSuperAdmin ? <InterviewStepsPage /> : <Navigate to="/" replace />
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <footer className="workspace-footer">
            <span>Made for meaningful connections.</span>
            <span>
              Workspace <span className="footer-dot">•</span> {new Date().getFullYear()}
            </span>
          </footer>
        </main>
      </div>
      <StickyNotes />
    </div>
  );
}
export function App() {
  const { user, loading, error, reload } = useAuth();
  if (loading)
    return (
      <div className="boot-screen">
        <Logo />
        <Loading />
      </div>
    );
  if (error)
    return (
      <div className="boot-screen">
        <Logo />
        <ErrorState message={error} retry={() => void reload()} />
      </div>
    );
  return user ? <Shell /> : <Login />;
}
