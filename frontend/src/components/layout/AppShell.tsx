import { GraduationCap, Bell, Download, Eye, EyeOff, Landmark, LayoutDashboard, LogOut, Menu, Moon, PiggyBank, Plus, Receipt, Settings, Shield, Sun, Target, Repeat, CreditCard, BarChart3, Lightbulb, Wallet, Tags, ArrowLeftRight, CalendarClock, HandCoins, TrendingDown, TrendingUp, ChevronsLeft, ScanLine, UserRound } from 'lucide-react';
import { useEffect, useState, type MouseEvent } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { QuickAddHost } from '@/components/TransactionForm';
import { Button, Modal } from '@/components/ui/primitives';
import { useGet } from '@/components/ui/hooks';
import { cn } from '@/lib/utils';
import { useAuth } from '@/store/auth';
import { useUI } from '@/store/ui';

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/transactions', label: 'Transactions', icon: Receipt },
  { to: '/income', label: 'Income', icon: TrendingUp },
  { to: '/expenses', label: 'Expenses', icon: TrendingDown },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/scan', label: 'Scan bill', icon: ScanLine },
  { to: '/transfers', label: 'Transfers', icon: ArrowLeftRight },
  { to: '/categories', label: 'Categories', icon: Tags },
  { to: '/budgets', label: 'Budgets', icon: Wallet },
  { to: '/goals', label: 'Savings goals', icon: Target },
  { to: '/debts', label: 'Debts & loans', icon: HandCoins },
  { to: '/bills', label: 'Bills', icon: CalendarClock },
  { to: '/recurring', label: 'Recurring', icon: Repeat },
  { to: '/subscriptions', label: 'Subscriptions', icon: CreditCard },
  { to: '/planner', label: 'Planner', icon: GraduationCap },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/insights', label: 'Insights', icon: Lightbulb },
  { to: '/profile', label: 'Profile', icon: UserRound },
];
const BOTTOM = [
  { to: '/dashboard', label: 'Home', icon: LayoutDashboard },
  { to: '/transactions', label: 'Activity', icon: Receipt },
  { to: '/budgets', label: 'Budgets', icon: Wallet },
  { to: '/goals', label: 'Goals', icon: PiggyBank },
];

const linkCls = ({ isActive }: { isActive: boolean }) => cn('flex items-center gap-3 rounded-md px-3 min-h-10 text-sm font-medium', isActive ? 'bg-brand-soft text-brand' : 'text-muted-foreground hover:bg-muted hover:text-foreground');

const getGreeting = (hour: number) => hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

export function AppShell() {
  const { me, logout } = useAuth();
  const { setTheme, hideBalances, toggleBalances, sidebarCollapsed, toggleSidebar, setQuickAdd } = useUI();
  const [more, setMore] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const nav = useNavigate();
  const profile = useGet<{ displayName?: string | null }>(['profile'], '/profile');
  const unread = useGet<{ unreadCount?: number }>(['notifications', 'bell'], '/notifications', { limit: 20, unread: 'true' });
  const count = unread.data?.unreadCount ?? 0;
  const [greeting, setGreeting] = useState(() => getGreeting(new Date().getHours()));
  const greetingName = profile.data?.displayName?.trim() || me?.name?.trim() || 'there';
  const isDark = document.documentElement.classList.contains('dark');
  const signOut = () => { void logout().catch(() => undefined).finally(() => nav('/login', { replace: true })); };

  useEffect(() => {
    const updateGreeting = () => setGreeting(getGreeting(new Date().getHours()));
    const timer = window.setInterval(updateGreeting, 60_000);
    window.addEventListener('focus', updateGreeting);
    document.addEventListener('visibilitychange', updateGreeting);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', updateGreeting);
      document.removeEventListener('visibilitychange', updateGreeting);
    };
  }, []);

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(ios && !standalone);
    if (standalone) return;

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installApp = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!installPrompt) {
      setShowInstallHelp(true);
      return;
    }
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
    } catch (error) {
      console.error('Unable to install MyWallet', error);
      setShowInstallHelp(isIOS);
    }
  };
  const showInstallButton = !!installPrompt || isIOS;

  return (
    <div className="flex min-h-dvh">
      <aside className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-card p-3 md:flex', sidebarCollapsed ? 'w-[72px]' : 'w-60')} aria-label="Main navigation">
        <div className="mb-4 flex items-center gap-2 px-2 py-2">
          <div className="grid h-8 w-8 place-items-center rounded-md bg-brand text-brand-foreground"><Wallet className="h-4 w-4" /></div>
          {!sidebarCollapsed && <span className="font-semibold">MyWallet</span>}
        </div>
        <nav className="nav-scrollbar flex-1 space-y-0.5 overflow-y-auto">
          {NAV.map((n) => <NavLink key={n.to} to={n.to} className={linkCls} title={n.label}><n.icon className="h-4 w-4 shrink-0" />{!sidebarCollapsed && n.label}</NavLink>)}
          {(me?.role === 'admin' || me?.role === 'super_admin') && <NavLink to="/admin" className={linkCls}><Shield className="h-4 w-4" />{!sidebarCollapsed && 'Admin'}</NavLink>}
        </nav>
        <button className="mt-2 flex min-h-10 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted" onClick={toggleSidebar} aria-label="Collapse sidebar"><ChevronsLeft className={cn('h-4 w-4', sidebarCollapsed && 'rotate-180')} />{!sidebarCollapsed && 'Collapse'}</button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur sm:px-6">
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMore(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></Button>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-medium">{greeting}, {greetingName}</p>
          </div>
          {showInstallButton && <Button variant="outline" size="sm" onClick={installApp} aria-label="Install app"><Download className="h-4 w-4" /><span className="hidden sm:inline">Install app</span></Button>}
          <Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={toggleBalances} aria-label={hideBalances ? 'Show balances' : 'Hide balances'} aria-pressed={hideBalances}>{hideBalances ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</Button>
          <Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={() => setTheme(isDark ? 'light' : 'dark')} aria-label="Toggle theme">{isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</Button>
          <Button variant="ghost" size="icon" className="relative" onClick={() => nav('/notifications')} aria-label={`Notifications${count ? ` (${count} unread)` : ''}`}>
            <Bell className="h-4 w-4" />{count > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-expense" />}
          </Button>
          <Button variant="primary" size="sm" className="hidden md:inline-flex" onClick={() => setQuickAdd(true)}><Plus className="h-4 w-4" />Add</Button>
          <Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={() => nav('/settings/preferences')} aria-label="Settings"><Settings className="h-4 w-4" /></Button>
          <Button variant="ghost" size="sm" onClick={signOut} aria-label="Log out"><LogOut className="h-4 w-4" /><span className="hidden sm:inline">Log out</span></Button>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 pb-28 sm:px-6 md:pb-8"><Outlet /></main>
      </div>

      {/* Mobile: bottom nav + floating quick-add */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-card md:hidden" aria-label="Primary">
        {BOTTOM.slice(0, 2).map((n) => <BottomLink key={n.to} {...n} />)}
        <div className="relative"><button onClick={() => setQuickAdd(true)} aria-label="Add transaction" className="absolute -top-6 left-1/2 grid h-14 w-14 -translate-x-1/2 place-items-center rounded-full bg-brand text-brand-foreground shadow-lg"><Plus className="h-6 w-6" /></button></div>
        {BOTTOM.slice(2).map((n) => <BottomLink key={n.to} {...n} />)}
      </nav>

      {more && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMore(false)} />
          <div className="nav-scrollbar absolute inset-y-0 left-0 w-72 overflow-y-auto bg-card p-3">
            {NAV.map((n) => <NavLink key={n.to} to={n.to} className={linkCls} onClick={() => setMore(false)}><n.icon className="h-4 w-4" />{n.label}</NavLink>)}
            {showInstallButton && <button className={cn(linkCls({ isActive: false }), 'w-full')} onClick={(event) => { setMore(false); void installApp(event); }}><Download className="h-4 w-4" />Install app</button>}
            <button className={cn(linkCls({ isActive: false }), 'w-full')} onClick={toggleBalances}><Eye className="h-4 w-4" />{hideBalances ? 'Show balances' : 'Hide balances'}</button>
            <button className={cn(linkCls({ isActive: false }), 'w-full')} onClick={() => setTheme(isDark ? 'light' : 'dark')}>{isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{isDark ? 'Light theme' : 'Dark theme'}</button>
            <NavLink to="/settings/preferences" className={linkCls} onClick={() => setMore(false)}><Settings className="h-4 w-4" />Settings</NavLink>
            {(me?.role === 'admin' || me?.role === 'super_admin') && <NavLink to="/admin" className={linkCls} onClick={() => setMore(false)}><Shield className="h-4 w-4" />Admin</NavLink>}
            <button className={cn(linkCls({ isActive: false }), 'w-full')} onClick={signOut}><LogOut className="h-4 w-4" />Log out</button>
          </div>
        </div>
      )}
      <Modal open={showInstallHelp} onOpenChange={setShowInstallHelp} title="Install MyWallet">
        <p className="text-sm text-muted-foreground">To add MyWallet to your Home Screen, tap the Share button in your browser, then choose <span className="font-medium text-foreground">Add to Home Screen</span>.</p>
      </Modal>
      <QuickAddHost />
    </div>
  );
}

const BottomLink = ({ to, label, icon: I }: { to: string; label: string; icon: any }) => (
  <NavLink to={to} className={({ isActive }) => cn('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]', isActive ? 'text-brand' : 'text-muted-foreground')}><I className="h-5 w-5" />{label}</NavLink>
);
