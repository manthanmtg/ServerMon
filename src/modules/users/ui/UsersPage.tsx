'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ProShell from '@/components/layout/ProShell';
import { AlertTriangle, RefreshCw, Search, ShieldCheck, UserPlus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isAbortError } from '@/lib/fetch-utils';
import { useToast } from '@/components/ui/toast';
import AddUserModal from './AddUserModal';
import { UsersList } from './UsersList';
import { fetchUsersList, isOSUserPayload, isWebUserPayload, mutateUsersApi } from './userApi';
import type { OSUser, UsersTab, WebUser } from './types';

export default function UsersPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<UsersTab>('os');
  const [osUsers, setOsUsers] = useState<OSUser[]>([]);
  const [webUsers, setWebUsers] = useState<WebUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const fetchAbortRef = useRef<AbortController | null>(null);

  const fetchData = useCallback(async () => {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setIsLoading(true);
    try {
      const [nextOsUsers, nextWebUsers] = await Promise.all([
        fetchUsersList('os', isOSUserPayload, controller.signal),
        fetchUsersList('web', isWebUserPayload, controller.signal),
      ]);

      if (controller.signal.aborted) return;

      setOsUsers(nextOsUsers);
      setWebUsers(nextWebUsers);
      setLoadError(null);
    } catch (err: unknown) {
      if (controller.signal.aborted || isAbortError(err)) return;
      const message = err instanceof Error ? err.message : 'Failed to fetch users data';
      setLoadError(message);
      toast({ title: 'Error', description: message, variant: 'destructive' });
    } finally {
      if (fetchAbortRef.current === controller) {
        setIsLoading(false);
      }
    }
  }, [toast]);

  useEffect(() => {
    void fetchData();
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [fetchData]);

  const handleDeleteUser = useCallback(
    async (type: UsersTab, identifier: string) => {
      if (!confirm(`Are you sure you want to delete this ${type} user?`)) return;

      try {
        const encoded = encodeURIComponent(identifier);
        const url =
          type === 'web'
            ? `/api/modules/users?type=web&id=${encoded}`
            : `/api/modules/users?type=os&username=${encoded}`;

        await mutateUsersApi(url, {
          method: 'DELETE',
          fallbackError: 'Failed to delete user',
        });

        toast({
          title: 'User Deleted',
          description: 'User has been removed successfully',
          variant: 'success',
        });
        void fetchData();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to delete user';
        toast({ title: 'Action Failed', description: message, variant: 'destructive' });
      }
    },
    [fetchData, toast]
  );

  const handleToggleSudo = useCallback(
    async (username: string, current: boolean) => {
      try {
        await mutateUsersApi('/api/modules/users', {
          method: 'PATCH',
          body: JSON.stringify({ type: 'os', username, sudo: !current }),
          fallbackError: 'Failed to update privileges',
        });

        toast({
          title: 'Success',
          description: `Sudo privileges ${!current ? 'granted' : 'revoked'}`,
          variant: 'success',
        });
        void fetchData();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to update privileges';
        toast({
          title: 'Error',
          description: message,
          variant: 'destructive',
        });
      }
    },
    [fetchData, toast]
  );

  const handleUpdateRole = useCallback(
    async (id: string, current: WebUser['role']) => {
      const newRole = current === 'admin' ? 'user' : 'admin';
      try {
        await mutateUsersApi('/api/modules/users', {
          method: 'PATCH',
          body: JSON.stringify({ type: 'web', id, role: newRole }),
          fallbackError: 'Failed to update user role',
        });

        toast({
          title: 'Success',
          description: `Role updated to ${newRole}`,
          variant: 'success',
        });
        void fetchData();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to update user';
        toast({ title: 'Error', description: message, variant: 'destructive' });
      }
    },
    [fetchData, toast]
  );

  const normalizedSearchQuery = useMemo(() => searchQuery.toLowerCase(), [searchQuery]);
  const filteredUsers = useMemo(() => {
    const users = activeTab === 'web' ? webUsers : osUsers;

    return users.filter((user) => user.username.toLowerCase().includes(normalizedSearchQuery));
  }, [activeTab, normalizedSearchQuery, osUsers, webUsers]);

  return (
    <ProShell title="Users & Permissions" subtitle="System Access Control">
      <div className="space-y-6">
        {/* Header Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div
            role="group"
            aria-label="User source"
            className="flex p-1 bg-accent/20 rounded-xl border border-border/50 max-w-fit"
          >
            <button
              type="button"
              aria-pressed={activeTab === 'os'}
              onClick={() => setActiveTab('os')}
              className={cn(
                'min-h-[44px] sm:min-h-0 px-6 py-2 rounded-lg text-sm font-semibold transition-all',
                activeTab === 'os'
                  ? 'bg-card shadow-sm text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              OS Users
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'web'}
              onClick={() => setActiveTab('web')}
              className={cn(
                'min-h-[44px] sm:min-h-0 px-6 py-2 rounded-lg text-sm font-semibold transition-all',
                activeTab === 'web'
                  ? 'bg-card shadow-sm text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Web Access
            </button>
          </div>

          <div className="flex flex-col xs:flex-row items-stretch xs:items-center gap-3">
            <div className="relative group flex-1 xs:min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
              <input
                type="text"
                aria-label="Search users"
                placeholder="Search users..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-0 pl-9 pr-4 py-2.5 bg-card border border-border rounded-xl text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all shadow-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="min-h-[44px] sm:min-h-0 px-4 py-2.5 bg-primary text-primary-foreground rounded-xl text-sm font-bold shadow-lg shadow-primary/20 hover:shadow-primary/30 transition-all flex items-center justify-center gap-2 shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              <span className="xs:hidden sm:inline">Add User</span>
              <span className="hidden xs:inline sm:hidden">Add</span>
            </button>
          </div>
        </div>

        {loadError && (
          <div
            role="alert"
            aria-label="Users load error"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-destructive/10 border border-destructive/20 text-destructive"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold">Failed to load users</p>
                <p className="text-xs text-destructive/90 mt-0.5">{loadError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void fetchData()}
              disabled={isLoading}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-destructive text-destructive-foreground text-xs font-bold hover:bg-destructive/90 disabled:opacity-50 transition-colors shrink-0"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} />
              Retry
            </button>
          </div>
        )}

        <UsersList
          activeTab={activeTab}
          users={filteredUsers}
          isLoading={isLoading}
          searchQuery={searchQuery}
          onDeleteUser={handleDeleteUser}
          onToggleSudo={handleToggleSudo}
          onUpdateRole={handleUpdateRole}
        />

        {/* Security Advisory */}
        <div className="p-4 rounded-2xl bg-primary/5 border border-primary/10 flex items-start gap-4">
          <div className="p-2 rounded-xl bg-primary/10 text-primary shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-primary mb-1">
              Identity Security Best Practices
            </h4>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Always prefer SSH keys over password authentication for system users. Regularly audit
              users with <b>sudo</b> privileges. For ServerMon access, ensure 2FA is enabled via the
              Security module.
            </p>
          </div>
        </div>
      </div>

      <AddUserModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSuccess={() => {
          toast({
            title: 'User Created',
            description: 'System user has been created successfully',
            variant: 'success',
          });
          fetchData();
        }}
      />
    </ProShell>
  );
}
