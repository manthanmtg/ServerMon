'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronsDown,
  Copy,
  Download,
  Maximize2,
  MoreHorizontal,
  Radio,
  WrapText,
} from 'lucide-react';
import { Button, ToggleButton } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useTailViewport } from './useTailViewport';
import {
  getOperationStatusPresentation,
  isLiveOperationStatus,
  type OperationStatus,
} from './operation-status';

export interface OperationLogViewerProps {
  output: string | string[];
  status: OperationStatus;
  label: string;
  follow?: boolean;
  onFollowChange?: (follow: boolean) => void;
  autoscroll?: boolean;
  onAutoscrollChange?: (autoscroll: boolean) => void;
  wrap?: boolean;
  onWrapChange?: (wrap: boolean) => void;
  onRequestFullscreen?: () => void;
  downloadableFilename?: string;
  error?: string | null;
  emptyMessage?: string;
  className?: string;
  maxHeightClassName?: string;
  compact?: boolean;
}

export function OperationLogViewer({
  output,
  status,
  label,
  follow,
  onFollowChange,
  autoscroll,
  onAutoscrollChange,
  wrap,
  onWrapChange,
  onRequestFullscreen,
  downloadableFilename = 'operation.log',
  error,
  emptyMessage = 'No logs were captured for this operation.',
  className,
  maxHeightClassName = 'max-h-[32rem]',
  compact = false,
}: OperationLogViewerProps) {
  const [pausedOutput, setPausedOutput] = useState<string | null>(null);
  const [internalAutoscroll, setInternalAutoscroll] = useState(true);
  const [internalWrap, setInternalWrap] = useState(true);
  const [copied, setCopied] = useState(false);
  const scrollTargetRef = useRef<HTMLSpanElement>(null);
  const latestOutput = useMemo(
    () => (Array.isArray(output) ? output.join('\n') : output),
    [output]
  );
  const live = isLiveOperationStatus(status);
  // Controlled viewers own their snapshot (or pause polling) outside this component.
  const canPauseLocally = follow === undefined && live && !compact;
  if (!canPauseLocally && pausedOutput !== null) setPausedOutput(null);
  const resolvedFollow = follow ?? pausedOutput === null;
  const displayedOutput = pausedOutput ?? latestOutput;
  const resolvedAutoscroll = autoscroll ?? internalAutoscroll;
  const resolvedWrap = wrap ?? internalWrap;
  const presentation = getOperationStatusPresentation(status);
  const tail = useTailViewport(displayedOutput, compact, live);
  const [copyError, setCopyError] = useState(false);

  useEffect(() => {
    if (
      !compact &&
      live &&
      resolvedAutoscroll &&
      typeof scrollTargetRef.current?.scrollIntoView === 'function'
    ) {
      scrollTargetRef.current.scrollIntoView({ block: 'end' });
    }
  }, [compact, live, displayedOutput, resolvedAutoscroll]);

  const updateFollow = () => {
    const next = !resolvedFollow;
    if (canPauseLocally) setPausedOutput(next ? null : latestOutput);
    onFollowChange?.(next);
  };

  const updateAutoscroll = () => {
    const next = !resolvedAutoscroll;
    setInternalAutoscroll(next);
    onAutoscrollChange?.(next);
  };

  const updateWrap = () => {
    const next = !resolvedWrap;
    setInternalWrap(next);
    onWrapChange?.(next);
  };

  const copyOutput = async () => {
    try {
      await navigator.clipboard.writeText(displayedOutput);
      setCopyError(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopyError(true);
    }
  };

  const downloadOutput = () => {
    const url = URL.createObjectURL(
      new Blob([displayedOutput], { type: 'text/plain;charset=utf-8' })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadableFilename;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      className={cn(
        '@container min-w-0',
        compact ? 'flex min-h-0 flex-col gap-2' : 'space-y-3',
        className
      )}
    >
      <span className="sr-only" aria-live="polite">
        Status changed: {presentation.label}
      </span>
      {compact ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <ToggleButton
            className="min-h-11 px-2"
            aria-label="Wrap output"
            aria-pressed={resolvedWrap}
            onClick={updateWrap}
          >
            <WrapText className="size-4 @max-xs:hidden" aria-hidden="true" /> Wrap
          </ToggleButton>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto min-h-11 px-2"
            onClick={tail.jumpToLatest}
          >
            <ChevronsDown className="size-4 @max-xs:hidden" aria-hidden="true" />{' '}
            {live && tail.following ? 'Following' : 'Jump to latest'}
          </Button>
          {displayedOutput && (
            <details className="relative">
              <summary
                aria-label="Output actions"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                <MoreHorizontal aria-hidden="true" className="size-5" />
              </summary>
              <div className="absolute right-0 z-10 grid w-44 rounded-xl border border-border bg-popover p-1 shadow-lg">
                <Button variant="ghost" className="min-h-11 justify-start" onClick={copyOutput}>
                  {copied ? 'Copied' : 'Copy output'}
                </Button>
                <Button variant="ghost" className="min-h-11 justify-start" onClick={downloadOutput}>
                  Download tail
                </Button>
              </div>
            </details>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 @max-sm:gap-1 @max-sm:[&>button[aria-pressed]]:px-1.5">
          {live && (
            <>
              <ToggleButton
                aria-label="Follow live output"
                aria-pressed={resolvedFollow}
                onClick={updateFollow}
              >
                <Radio className="size-4 @max-sm:hidden" aria-hidden="true" />
                Follow
              </ToggleButton>
              <ToggleButton
                aria-label="Autoscroll output"
                aria-pressed={resolvedAutoscroll}
                onClick={updateAutoscroll}
              >
                <ChevronsDown className="size-4 @max-sm:hidden" aria-hidden="true" />
                Autoscroll
              </ToggleButton>
            </>
          )}
          <ToggleButton aria-label="Wrap output" aria-pressed={resolvedWrap} onClick={updateWrap}>
            <WrapText className="size-4 @max-sm:hidden" aria-hidden="true" />
            Wrap
          </ToggleButton>
          {displayedOutput && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-11"
                aria-label="Copy logs"
                onClick={copyOutput}
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-11"
                aria-label="Download logs"
                onClick={downloadOutput}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download
              </Button>
            </>
          )}
          {onRequestFullscreen && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="ml-auto h-11 w-11"
              aria-label="Open logs full screen"
              onClick={onRequestFullscreen}
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
      <span className="sr-only" role="status">
        {copied ? 'Logs copied to clipboard.' : ''}
      </span>
      {copyError && (
        <p role="status" className="text-xs text-muted-foreground">
          Clipboard unavailable. Select the output to copy it.
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      <div
        ref={compact ? tail.viewportRef : undefined}
        onScroll={compact ? tail.onScroll : undefined}
        role="region"
        aria-label={`${label} scroll area`}
        tabIndex={0}
        className={cn(
          'overflow-auto rounded-xl border border-border bg-muted/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          compact && 'min-h-0 flex-1 overscroll-contain',
          maxHeightClassName
        )}
      >
        <pre
          role="log"
          aria-label={label}
          aria-live="off"
          className={cn(
            'min-h-32 p-4 font-mono text-sm leading-relaxed text-foreground',
            resolvedWrap ? 'whitespace-pre-wrap wrap-anywhere' : 'whitespace-pre'
          )}
        >
          {displayedOutput || (
            <span className="font-sans text-muted-foreground">{emptyMessage}</span>
          )}
          {!compact && live && resolvedAutoscroll && (
            <span ref={scrollTargetRef} aria-hidden="true" />
          )}
        </pre>
      </div>
    </section>
  );
}
