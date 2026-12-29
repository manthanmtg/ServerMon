'use client';

import { useIsMobile } from '@/lib/useIsMobile';
import { useState } from 'react';
import { Badge, Button, Panel, bytes, time, useLLM } from './shared';

export function Jobs({ instanceId }: { instanceId?: string }) {
  const mobile = useIsMobile();
  const { d, operator, run } = useLLM();
  const jobs = d.jobs.filter((j) => !instanceId || j.instanceId === instanceId);
  const [limit, more] = useState(8);
  return (
    <Panel
      title="Job history"
      aside={<Badge>{jobs.filter((j) => !j.finished).length} active</Badge>}
    >
      {!jobs.length && <p>No jobs yet.</p>}
      {jobs.slice(0, limit).map((j) => {
        const total = j.layers?.reduce((a, b) => a + b.total, 0),
          done = j.layers?.reduce((a, b) => a + b.completed, 0);
        return (
          <div className="ll-line" key={j._id}>
            <div className="ll-row">
              <strong>
                {j.op} · {j.model || d.instances.find((i) => i._id === j.instanceId)?.name}
              </strong>
              <Badge good={j.state === 'succeeded'} bad={!!j.error}>
                {j.state}
              </Badge>
              {operator && !j.finished && ['pull', 'create', 'benchmark'].includes(j.op) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={j.state === 'cancelling'}
                  onClick={() => {
                    if (!mobile || confirm('Cancel this job?')) void run('cancel', null, j._id);
                  }}
                >
                  {j.state === 'cancelling' ? 'Cancelling…' : 'Cancel'}
                </Button>
              )}
            </div>
            <small>
              {j.actor} · {time(j.created)} · {j.progress} {j.error}
            </small>
            {j.log && (
              <details>
                <summary>Operation log</summary>
                {j.log.map((l, n) => (
                  <p key={n}>
                    {time(l.at)} · {l.progress}
                  </p>
                ))}
              </details>
            )}
            {!!total && (
              <details>
                <summary>
                  {bytes(done)} / {bytes(total)} reported
                </summary>
                {j.layers!.map((l) => (
                  <div key={l.digest}>
                    {l.digest.slice(0, 19)} · {bytes(l.completed)} / {bytes(l.total)}
                    <progress aria-label="Layer progress" max={l.total} value={l.completed} />
                  </div>
                ))}
              </details>
            )}
          </div>
        );
      })}
      {jobs.length > limit && (
        <Button variant="ghost" onClick={() => more(limit + 8)}>
          Show more
        </Button>
      )}
    </Panel>
  );
}
