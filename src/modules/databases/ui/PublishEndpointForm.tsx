import { z } from 'zod';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ManagedDatabaseDTO } from '../types';
import { DatabasePortInput } from './DatabasePortInput';
import { DiscoverySelect } from './EndpointConnections';
import { useDatabasePort } from './useDatabasePort';

const field =
  'mt-1.5 block min-h-11 w-full rounded-lg border border-input bg-background px-3 font-normal';

const network = z.union([z.cidrv4(), z.cidrv6()]);
export function useEndpointDraft(
  target: string,
  databaseId?: string,
  saved?: ManagedDatabaseDTO['endpoint'],
  creation?: { templateId: string; hostPort: number },
  enabled = true
) {
  const [value, setValue] = useState(saved ? String(saved.port) : '');
  const port = useDatabasePort(target, value, enabled, setValue, databaseId, creation);
  const validPort = port.state === 'automatic' || port.state === 'available';
  // Restoring an old listener always requires a fresh opt-in for unrestricted access.
  const [allowAll, setAllowAll] = useState(false);
  const [cidrs, setCidrs] = useState(saved?.cidrs.join(', ') ?? '');
  const [tlsMode, setTlsMode] = useState(saved ? (saved.tlsMode ?? 'private') : 'letsencrypt');

  const networks = cidrs.split(',').map((s) => s.trim());
  const validNetworks =
    allowAll ||
    (networks.length <= 64 &&
      networks.every((s) => network.safeParse(s).success && Number(s.split('/')[1]) > 0));
  function options(form: HTMLFormElement, host: string) {
    if (!validPort || !validNetworks) return;
    if (
      allowAll &&
      !window.confirm(
        'Allow login attempts to ' +
          host +
          ' from any IP address that can reach the hub? TLS and database credentials are still required.'
      )
    )
      return;
    const data = new FormData(form);
    const srv = data.get('srv');
    return {
      tlsMode,
      ...(data.has('manageFirewall') ? { manageFirewall: true } : {}),
      ...(value ? { port: Number(value) } : {}),
      ...(srv ? { srv } : {}),
      ...(allowAll ? { allowAll: true, cidrs: [] } : { cidrs: networks }),
    };
  }
  return {
    valid: validPort && validNetworks,
    options,
    port,
    value,
    setValue,
    allowAll,
    setAllowAll,
    cidrs,
    setCidrs,
    tlsMode,
    setTlsMode,
    validNetworks,
  };
}

export function EndpointFields({
  draft,
  templateId,
  saved,
  defaultFirewall = !!saved?.firewall,
}: {
  draft: ReturnType<typeof useEndpointDraft>;
  templateId: ManagedDatabaseDTO['templateId'];
  saved?: ManagedDatabaseDTO['endpoint'];
  defaultFirewall?: boolean;
}) {
  const id = useId();
  const {
    port,
    value,
    setValue,
    allowAll,
    setAllowAll,
    cidrs,
    setCidrs,
    tlsMode,
    setTlsMode,
    validNetworks,
  } = draft;
  return (
    <>
      <div className="min-w-0">
        <label className="block min-w-0 font-medium">
          Endpoint certificate
          <select
            className={field}
            name="tlsMode"
            value={tlsMode}
            onChange={(e) => setTlsMode(e.target.value as typeof tlsMode)}
          >
            <option value="letsencrypt">Let’s Encrypt · automatic</option>
            <option value="private">Private CA · download required</option>
          </select>
        </label>
        <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
          {tlsMode === 'letsencrypt'
            ? 'Automatic renewal. The hub needs public DNS, Certbot, Nginx and port 80.'
            : 'Clients need the private CA certificate to verify this endpoint.'}
        </p>
      </div>
      <div className="min-w-0 space-y-1.5">
        <label htmlFor={id} className="block font-medium">
          Hub TCP port
        </label>
        <DatabasePortInput
          id={id}
          gateway
          port={port}
          value={value}
          onChange={setValue}
          hostLabel="the hub"
        />
      </div>
      <div className="min-w-0 space-y-1">
        <label className="block min-w-0 font-medium">
          Allowed client CIDRs
          <input
            className={field}
            required={!allowAll}
            disabled={allowAll}
            value={allowAll ? '' : cidrs}
            onChange={(e) => setCidrs(e.target.value)}
            placeholder={allowAll ? 'All IP addresses' : '203.0.113.20/32'}
          />
        </label>
        {!validNetworks && cidrs.trim() && (
          <p role="alert" className="text-xs text-destructive">
            Enter comma-separated client networks, for example 192.0.2.1/32. Use Allow all clients
            for unrestricted access.
          </p>
        )}
        <label className="flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={allowAll}
            onChange={(e) => setAllowAll(e.target.checked)}
          />
          Allow all clients
        </label>
        {allowAll && (
          <p role="alert" className="text-sm text-warning">
            Anyone who can reach this port can attempt to sign in. TLS and database credentials are
            still required.
          </p>
        )}
      </div>
      {templateId !== 'mysql' && <DiscoverySelect configured={saved?.srv?.mode} />}
      <label className="flex min-h-11 items-start gap-2 text-sm sm:col-span-2">
        <input
          type="checkbox"
          name="manageFirewall"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          defaultChecked={defaultFirewall}
        />
        <span>
          <span className="block font-medium">Manage the hub firewall (UFW)</span>
          <span className="text-xs text-muted-foreground">
            Allow the selected clients on this TCP port until you disable the endpoint. Cloud
            firewall rules are separate.
          </span>
        </span>
      </label>
    </>
  );
}
export function PublishEndpointForm({
  database,
  target,
  host,
  saved,
  onPublish,
}: {
  database: Pick<ManagedDatabaseDTO, 'id' | 'templateId'>;
  target: string;
  host: string;
  saved?: ManagedDatabaseDTO['endpoint'];
  onPublish: (values: Record<string, unknown>) => Promise<void>;
}) {
  const draft = useEndpointDraft(target, database.id, saved);
  return (
    <form
      className="grid items-start gap-4 sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const options = draft.options(event.currentTarget, host);
        if (!options) return;
        await onPublish({ host, ...options });
        if (draft.value) draft.port.retry();
      }}
    >
      <EndpointFields draft={draft} templateId={database.templateId} saved={saved} />
      {saved && (
        <p className="text-sm sm:col-span-2">
          Check the previous port and DNS settings. Confirm which clients should have access before
          republishing.
        </p>
      )}
      <Button
        type="submit"
        className="h-11 sm:col-span-2 sm:justify-self-end"
        disabled={!draft.valid}
      >
        Publish through hub
      </Button>
    </form>
  );
}
