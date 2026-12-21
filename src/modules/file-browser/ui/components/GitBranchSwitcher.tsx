'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, GitBranch } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface GitBranchSwitcherProps {
  branch: string;
  branches: string[];
  remotes: string[];
  busy: string | null;
  showBranches: boolean;
  branchBtnRef: React.RefObject<HTMLButtonElement | null>;
  dropdownPos: { top: number; left: number };
  doAction: (action: string, extra: Record<string, string>, label?: string) => Promise<void>;
  setShowBranches: (show: boolean) => void;
}

export function GitBranchSwitcher({
  branch,
  branches,
  remotes,
  busy,
  showBranches,
  branchBtnRef,
  dropdownPos,
  doAction,
  setShowBranches,
}: GitBranchSwitcherProps) {
  return (
    <div className="min-w-0">
      <button
        ref={branchBtnRef}
        type="button"
        onClick={() => setShowBranches(!showBranches)}
        className="flex items-center gap-2 rounded-xl border border-border/40 bg-background/80 px-3 py-1.5 transition-all hover:bg-accent hover:border-border active:scale-95 min-w-0 max-w-full"
      >
        <GitBranch className="w-3.5 h-3.5 text-primary shrink-0" />
        <span className="font-semibold text-foreground truncate" title={branch}>
          {branch}
        </span>
        <ChevronDown
          className={cn(
            'w-3 h-3 text-muted-foreground transition-transform shrink-0',
            showBranches && 'rotate-180'
          )}
        />
      </button>

      {showBranches &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[9998]" onClick={() => setShowBranches(false)} />
            <div
              className="fixed z-[9999] w-56 max-h-64 overflow-y-auto rounded-xl border border-border shadow-2xl text-xs"
              style={{
                top: dropdownPos.top,
                left: dropdownPos.left,
                backgroundColor: 'var(--popover)',
                color: 'var(--popover-foreground)',
                overscrollBehavior: 'contain',
              }}
            >
              <div className="p-1.5">
                <p className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                  Local
                </p>
                {branches.map((b) => (
                  <button
                    key={b}
                    type="button"
                    disabled={b === branch || Boolean(busy)}
                    onClick={async () => {
                      setShowBranches(false);
                      await doAction('checkout', { branch: b }, `Switched to ${b}`);
                    }}
                    className={cn(
                      'flex items-center gap-2 w-full rounded-lg px-2.5 py-2 text-left transition-colors disabled:cursor-wait disabled:opacity-50',
                      b === branch
                        ? 'bg-primary/10 text-primary font-semibold'
                        : 'hover:bg-accent text-foreground'
                    )}
                  >
                    {b === branch && <Check className="w-3 h-3" />}
                    <span className={cn('truncate', b !== branch && 'ml-5')}>{b}</span>
                  </button>
                ))}

                {remotes.length > 0 && (
                  <>
                    <div className="my-1 h-px bg-border" />
                    <p className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                      Remote
                    </p>
                    {remotes.map((b) => {
                      const localName = b.split('/').slice(1).join('/');
                      return (
                        <button
                          key={b}
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={async () => {
                            setShowBranches(false);
                            await doAction(
                              'checkout',
                              { branch: localName },
                              `Switched to ${localName}`
                            );
                          }}
                          className="flex items-center gap-2 w-full rounded-lg px-2.5 py-2 text-left hover:bg-accent text-muted-foreground transition-colors disabled:cursor-wait disabled:opacity-50"
                        >
                          <span className="ml-5 truncate text-[11px]">{b}</span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            </div>
          </>,
          document.body
        )}
    </div>
  );
}
