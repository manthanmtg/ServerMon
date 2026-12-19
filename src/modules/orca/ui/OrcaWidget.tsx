'use client';
import Link from 'next/link';
import { Waves, ArrowUpRight } from 'lucide-react';
import { useState, useEffect } from 'react';
export default function OrcaWidget() {
  const [state, setState] = useState('');
  useEffect(() => {
    void fetch('/api/modules/orca?widget=1')
      .then(async (r) => {
        if (r.ok) setState((await r.json()).status);
      })
      .catch(() => {});
  }, []);
  return state ? (
    <Link
      href="/orca"
      className="flex items-center gap-3 rounded-xl border bg-card p-4 hover:bg-muted"
    >
      <Waves className="text-primary" />
      Orca <span className="ml-auto capitalize text-muted-foreground">{state}</span>
      <ArrowUpRight size={16} />
    </Link>
  ) : null;
}
