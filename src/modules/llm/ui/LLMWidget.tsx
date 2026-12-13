'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Orbit, ArrowUpRight } from 'lucide-react';
import type { Instance } from '@/lib/llm/contract';
export default function LLMWidget({ nodeId }: { nodeId?: string }) {
  const [summary, set] = useState<string>();
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const res = await fetch('/api/modules/llm?summary');
        if (!res.ok) throw new Error();
        const all: (Instance & { count: number })[] = await res.json();
        const rows = all.filter((i) => !nodeId || i.serverId === nodeId);
        if (live)
          set(
            rows.length
              ? rows.filter((i) => i.enabled && i.seen && !i.error && Date.now() - i.seen < 150000)
                  .length +
                  ' / ' +
                  rows.length +
                  ' reachable · ' +
                  rows.reduce((n, i) => n + i.count, 0) +
                  ' models'
              : 'No instances registered'
          );
      } catch {
        if (live) set('Status unavailable');
      }
    }
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [nodeId]);
  return (
    <Link
      href="/llm?view=Instances"
      className="flex gap-3 items-center rounded-xl border border-border bg-card p-4 text-sm hover:border-primary"
    >
      <Orbit className="text-primary" size={20} />
      <strong>LLM</strong>
      <span className="text-muted-foreground">{summary ?? 'Checking…'}</span>
      <ArrowUpRight size={16} className="ml-auto" />
    </Link>
  );
}
