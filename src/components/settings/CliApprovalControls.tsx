'use client';

import type { ReactNode } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  CLI_PERMISSIONS,
  type CliPermission,
  type CreateCliTokenInput,
} from '@/lib/cli/token-settings';

const permissionLabels: Record<CliPermission, string> = {
  read: 'Read',
  write: 'Write',
  execute: 'Execute',
};

export function CliApprovalShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-primary/10 p-2">
              <KeyRound aria-hidden="true" className="h-5 w-5 text-primary" />
            </div>
            <div>
              <CardTitle className="text-lg">{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">{children}</CardContent>
      </Card>
    </main>
  );
}

export function CliApprovalLoadingFallback() {
  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background">
      <Loader2
        role="status"
        aria-label="Loading"
        className="h-6 w-6 animate-spin text-muted-foreground"
      />
    </main>
  );
}

export function CliTokenGrantFields({
  name,
  onNameChange,
  lifetimeDays,
  onLifetimeDaysChange,
  permissions,
  onPermissionsChange,
  disabled,
  namePlaceholder = 'e.g. dev-laptop',
}: {
  name: string;
  onNameChange: (value: string) => void;
  lifetimeDays: CreateCliTokenInput['lifetimeDays'];
  onLifetimeDaysChange: (value: CreateCliTokenInput['lifetimeDays']) => void;
  permissions: CliPermission[];
  onPermissionsChange: (value: CliPermission[]) => void;
  disabled?: boolean;
  namePlaceholder?: string;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-40">
          <Input
            label="Token name"
            value={name}
            maxLength={60}
            required
            disabled={disabled}
            placeholder={namePlaceholder}
            onChange={(event) => onNameChange(event.target.value)}
          />
        </div>
        <label className="space-y-1.5 text-sm font-medium text-foreground">
          <span>Expires in</span>
          <select
            value={lifetimeDays}
            disabled={disabled}
            onChange={(event) => onLifetimeDaysChange(event.target.value === '90' ? 90 : 30)}
            className="block h-10 min-h-11 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:min-h-0"
          >
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
      </div>

      <fieldset disabled={disabled}>
        <legend className="text-sm font-medium text-foreground">Permissions</legend>
        <div className="mt-1 flex flex-wrap gap-x-5">
          {CLI_PERMISSIONS.map((permission) => (
            <label
              key={permission}
              className="flex min-h-11 items-center gap-2 text-sm text-foreground cursor-pointer"
            >
              <input
                type="checkbox"
                checked={permissions.includes(permission)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  const next = checked
                    ? [...permissions, permission]
                    : permissions.filter((item) => item !== permission);
                  onPermissionsChange(next);
                }}
                className="h-4 w-4 accent-primary"
              />
              {permissionLabels[permission]}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Execute grants full shell access on this server and terminal-enabled Fleet nodes,
          potentially as root.
        </p>
      </fieldset>
    </div>
  );
}
