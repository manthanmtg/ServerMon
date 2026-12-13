'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from '@/lib/ThemeContext';
import { useBrand } from '@/lib/BrandContext';
import ThemeSelector from './ThemeSelector';
import { Activity, LogOut, Menu, X, Power, LoaderCircle, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { resilientFetch } from '@/lib/fetch-utils';
import { useToast } from '@/components/ui/toast';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import QuickAccessBar from '@/components/layout/QuickAccessBar';
import { Tooltip } from '@/components/ui/tooltip';
import {
  footerNavItems,
  HUB_SETUP_DISABLED_REASON,
  navGroups,
} from '@/components/layout/navigation';

interface ProShellProps {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  headerContent?: React.ReactNode;
}

function getBrowserStorage(): Storage | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return null;
  if (
    typeof window.localStorage.getItem !== 'function' ||
    typeof window.localStorage.setItem !== 'function'
  ) {
    return null;
  }
  return window.localStorage;
}

const SidebarNav = React.memo(function SidebarNav({
  pathname,
  onNavigate,
  onLogout,
  agentInstalled,
}: {
  pathname: string;
  onNavigate?: () => void;
  onLogout: () => void;
  agentInstalled?: boolean;
}) {
  const { settings } = useBrand();
  const navRef = React.useRef<HTMLElement>(null);
  const navLinkClass = (isActive: boolean) =>
    cn(
      'relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] font-medium transition-all duration-200 min-h-[44px] group',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
      isActive
        ? 'bg-primary text-primary-foreground border border-primary/40 shadow-sm shadow-primary/25'
        : 'text-sidebar-foreground hover:bg-accent hover:text-foreground hover:translate-x-1 active:bg-accent active:translate-x-0.5'
    );

  // Restore scroll position
  useEffect(() => {
    const storage = getBrowserStorage();
    const savedScroll = storage?.getItem('sidebar-scroll');
    if (savedScroll && navRef.current) {
      navRef.current.scrollTop = parseInt(savedScroll, 10);
    }
  }, []);

  // Save scroll position
  const handleScroll = (e: React.UIEvent<HTMLElement>) => {
    getBrowserStorage()?.setItem('sidebar-scroll', e.currentTarget.scrollTop.toString());
  };

  return (
    <div className="flex flex-col h-full">
      <div className="h-14 flex items-center gap-2.5 px-5 border-b border-sidebar-border shrink-0">
        <div className="w-7 h-7 rounded-lg overflow-hidden flex items-center justify-center">
          {settings.logoBase64 ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={settings.logoBase64} alt="Logo" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full bg-primary flex items-center justify-center">
              <Activity className="w-4 h-4 text-primary-foreground" />
            </div>
          )}
        </div>
        <span className="text-sm font-bold text-foreground tracking-tight">
          {settings.pageTitle}
        </span>
      </div>

      <nav ref={navRef} onScroll={handleScroll} className="flex-1 overflow-y-auto py-4 px-3">
        {navGroups.map((group) => (
          <div key={group.label} className="mb-5">
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider px-3 mb-1.5">
              {group.label}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = pathname === item.href;
                if (agentInstalled && item.href === '/fleet/setup') {
                  return (
                    <Tooltip
                      key={item.href}
                      side="right"
                      className="w-full"
                      content={HUB_SETUP_DISABLED_REASON}
                    >
                      <div
                        role="link"
                        aria-disabled="true"
                        tabIndex={0}
                        title={HUB_SETUP_DISABLED_REASON}
                        className={cn(
                          navLinkClass(false),
                          'w-full opacity-50 cursor-not-allowed hover:bg-transparent hover:text-sidebar-foreground hover:translate-x-0 active:bg-transparent active:translate-x-0'
                        )}
                      >
                        <item.icon className="w-4 h-4 shrink-0" />
                        {item.label}
                      </div>
                    </Tooltip>
                  );
                }
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    className={navLinkClass(isActive)}
                  >
                    <item.icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-sidebar-border space-y-0.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {footerNavItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={navLinkClass(isActive)}
            >
              <item.icon className="w-4 h-4 shrink-0" />
              {item.label}
            </Link>
          );
        })}
        <button
          onClick={onLogout}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] font-medium text-sidebar-foreground hover:bg-destructive/10 hover:text-destructive active:bg-destructive/10 transition-colors cursor-pointer min-h-[44px]"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          Log out
        </button>
      </div>
    </div>
  );
});

const CommandSearch = dynamic(() => import('@/components/layout/CommandSearch'), {
  ssr: false,
});

export default function ProShell({ children, title, subtitle, headerContent }: ProShellProps) {
  useTheme();
  const pathname = usePathname();
  const { settings } = useBrand();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { toast } = useToast();
  const [showRebootConfirm, setShowRebootConfirm] = useState(false);
  const [isRebooting, setIsRebooting] = useState(false);
  const [commandSearchOpen, setCommandSearchOpen] = useState(false);
  const [agentInstalled, setAgentInstalled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (typeof fetch !== 'function') return;
    fetch('/api/modules/updates/agent')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { agent?: { installed?: boolean } } | null) => {
        if (!cancelled && data?.agent?.installed) {
          setAgentInstalled(true);
        }
      })
      .catch(() => {
        // Ignore transient or test-environment fetch failures
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Update document title
  useEffect(() => {
    const originalTitle = document.title;
    if (settings.pageTitle) {
      document.title = `${title} | ${settings.pageTitle}`;
    }
    return () => {
      document.title = originalTitle;
    };
  }, [title, settings.pageTitle]);

  // Close sidebar on route change and lock body scroll when open
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (sidebarOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [sidebarOpen]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandSearchOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleLogout = React.useCallback(async () => {
    try {
      await resilientFetch('/api/auth/logout', { method: 'POST', timeout: 5000 });
    } finally {
      router.push('/login');
    }
  }, [router]);

  const handleNavigate = React.useCallback(() => {
    setSidebarOpen(false);
  }, []);

  const handleReboot = async () => {
    setShowRebootConfirm(false);
    setIsRebooting(true);
    try {
      const response = await resilientFetch('/api/system/reboot', {
        method: 'POST',
        timeout: 15000,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to issue reboot command');

      toast({
        title: 'System Rebooting',
        description: data.message,
        variant: 'success',
      });
    } catch (error: unknown) {
      toast({
        title: 'Reboot Failed',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      });
      setIsRebooting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-[232px] border-r border-sidebar-border bg-sidebar shrink-0 sticky top-0 h-screen">
        <SidebarNav pathname={pathname} onLogout={handleLogout} agentInstalled={agentInstalled} />
      </aside>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
            className="absolute inset-0 bg-background/80 backdrop-blur-sm cursor-default border-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          />
          <aside className="absolute left-0 top-0 bottom-0 w-[260px] bg-sidebar border-r border-sidebar-border shadow-xl animate-fade-in">
            <SidebarNav
              pathname={pathname}
              onNavigate={handleNavigate}
              onLogout={handleLogout}
              agentInstalled={agentInstalled}
            />
          </aside>
        </div>
      )}

      {/* Main Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="h-14 flex items-center justify-between px-4 lg:px-6 border-b border-border bg-background sticky top-0 z-40">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              className="lg:hidden p-2 -ml-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent active:bg-accent transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label="Toggle sidebar"
            >
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-sm font-semibold text-foreground truncate">{title}</h1>
              {subtitle && (
                <>
                  <span className="text-muted-foreground/40 shrink-0">/</span>
                  <span className="text-sm text-muted-foreground truncate hidden sm:inline">
                    {subtitle}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
            {headerContent && (
              <div className="hidden xl:flex items-center gap-2 min-w-0 max-w-[32rem] overflow-x-auto">
                {headerContent}
              </div>
            )}

            <button
              onClick={() => setCommandSearchOpen(true)}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:h-9 sm:w-9"
              aria-label="Open search"
              title="Open search"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              onClick={() => setShowRebootConfirm(true)}
              disabled={isRebooting}
              className={cn(
                'flex items-center justify-center h-11 w-11 rounded-xl transition-all duration-300 sm:h-9 sm:w-9',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                'bg-destructive/10 text-destructive border border-destructive/20 hover:bg-destructive hover:text-white hover:shadow-lg hover:shadow-destructive/20',
                'active:scale-95 disabled:opacity-50 disabled:grayscale disabled:pointer-events-none'
              )}
              title="Reboot System"
              aria-label="Reboot System"
            >
              {isRebooting ? (
                <LoaderCircle className="w-4 h-4 animate-spin" />
              ) : (
                <Power className="w-4 h-4" />
              )}
            </button>

            <ThemeSelector />

            <div className="hidden xs:flex items-center gap-2 pl-2 sm:pl-3 border-l border-border">
              <div className="w-8 h-8 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-xs font-semibold text-primary">
                A
              </div>
            </div>
          </div>
        </header>

        {/* Quick Access Bar */}
        {pathname === '/dashboard' && <QuickAccessBar agentInstalled={agentInstalled} />}

        {/* Content */}
        <main className="flex-1 p-3 sm:p-4 lg:p-6 overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>

      <ConfirmationModal
        isOpen={showRebootConfirm}
        onCancel={() => setShowRebootConfirm(false)}
        onConfirm={handleReboot}
        title="System Reboot"
        message="Are you sure you want to reboot the system? This will terminate all active processes and disconnect all sessions."
        verificationText="reboot"
        confirmLabel="Reboot Now"
        variant="danger"
        isLoading={isRebooting}
      />
      {commandSearchOpen && (
        <CommandSearch isOpen={true} onClose={() => setCommandSearchOpen(false)} />
      )}
    </div>
  );
}
