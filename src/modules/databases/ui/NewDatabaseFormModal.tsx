'use client';

import { EndpointFields, useEndpointDraft } from './PublishEndpointForm';
import { useState, type ReactNode } from 'react';
import { useDatabasePort } from './useDatabasePort';
import { DatabasePortInput } from './DatabasePortInput';
import { Eye, EyeOff, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { dataRootSchema, dataRootMessage } from '../storage';
import type { DatabaseTemplateId } from '../types';

interface DatabaseTemplateOption {
  id: DatabaseTemplateId;
  label: string;
  versions: string[];
  defaultVersion: string;
  defaultPort: string;
  defaultUsername: string;
  defaultDatabaseName: string;
}

export interface DatabaseFormState {
  templateId: DatabaseTemplateId;
  version: string;
  name: string;
  port: string;
  username: string;
  password: string;
  databaseName: string;
  memoryMb: string;
  cpus: string;
  backupHours: string;
  publicHost: string;
  dataRoot: string;
}

const templates: DatabaseTemplateOption[] = [
  {
    id: 'postgres',
    label: 'PostgreSQL',
    versions: ['15', '16', '17'],
    defaultVersion: '17',
    defaultPort: '5432',
    defaultUsername: 'servermon',
    defaultDatabaseName: 'servermon',
  },
  {
    id: 'mongo',
    label: 'MongoDB',
    versions: ['7', '8'],
    defaultVersion: '8',
    defaultPort: '27017',
    defaultUsername: 'servermon',
    defaultDatabaseName: 'appdb',
  },
  {
    id: 'mysql',
    label: 'MySQL',
    versions: ['8', '9'],
    defaultVersion: '8',
    defaultPort: '3306',
    defaultUsername: 'servermon',
    defaultDatabaseName: 'servermon',
  },
];

export const databaseTemplateMap = Object.fromEntries(
  templates.map((template) => [template.id, template])
) as Record<DatabaseTemplateId, DatabaseTemplateOption>;

export const initialDatabaseForm: DatabaseFormState = {
  templateId: 'postgres',
  version: '17',
  name: '',
  port: '5432',
  username: 'servermon',
  password: '',
  databaseName: 'servermon',
  memoryMb: '1024',
  cpus: '1',
  backupHours: '0',
  publicHost: '',
  dataRoot: '',
};

export function databaseFormToPayload(form: DatabaseFormState) {
  return {
    name: form.name,
    templateId: form.templateId,
    version: form.version,
    port: Number(form.port),
    username: form.username,
    password: form.password,
    databaseName: form.databaseName,
    memoryMb: Number(form.memoryMb),
    cpus: Number(form.cpus),
    backupHours: Number(form.backupHours),
    dataRoot: form.dataRoot.trim() || undefined,
    publicRoute: false,
    publicHost: form.publicHost.trim() ? form.publicHost.trim() : undefined,
    sslMode: 'require',
  };
}

function fieldClassName() {
  return 'min-h-[44px] w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20';
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint && <span className="block text-xs leading-5 text-muted-foreground">{hint}</span>}
    </div>
  );
}

function randomPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*';
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

interface NewDatabaseFormModalProps {
  gateway: boolean;
  hostLabel: string;
  hosts: { id: string; name: string }[];
  hostId: string;
  onHostChange: (id: string) => void;
  defaultDataRoot?: string;
  error?: string | null;
  form: DatabaseFormState;
  submitting: boolean;
  revealedPassword: boolean;
  onClose: () => void;
  onSubmit: (endpoint?: Record<string, unknown>) => void;
  onUpdateForm: <K extends keyof DatabaseFormState>(key: K, value: DatabaseFormState[K]) => void;
  onUpdateTemplate: (templateId: DatabaseTemplateId) => void;
  onTogglePassword: () => void;
}

export function NewDatabaseFormModal({
  hostLabel,
  gateway,
  hosts,
  hostId,
  onHostChange,
  defaultDataRoot,
  error,
  form,
  submitting,
  revealedPassword,
  onClose,
  onSubmit,
  onUpdateForm,
  onUpdateTemplate,
  onTogglePassword,
}: NewDatabaseFormModalProps) {
  const online = hosts.some((host) => host.id === hostId);
  const port = useDatabasePort(hostId, form.port, online, (value) => onUpdateForm('port', value));
  const [publish, setPublish] = useState(false);
  const draft = useEndpointDraft(
    hostId,
    'new',
    undefined,
    { templateId: form.templateId, hostPort: Number(form.port) },
    publish && gateway && online && port.state === 'available'
  );
  const canSubmit =
    port.state === 'available' &&
    (!publish || (gateway && !!form.publicHost.trim() && draft.valid));
  const root = defaultDataRoot || port.defaultDataRoot;
  const custom = form.dataRoot.trim();
  const invalid = !!custom && !dataRootSchema.safeParse(custom).success;
  const parent = (custom || root || '').replace(/\/+$/, '');
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (invalid || submitting || !canSubmit) return;
          if (!publish) return onSubmit();
          const options = draft.options(event.currentTarget, form.publicHost.trim());
          if (options) onSubmit(options);
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-database-title"
        className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-border bg-card shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card px-5 py-4">
          <div>
            <h2 id="new-database-title" className="text-lg font-semibold">
              New Database
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Save the application password before continuing.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close new database dialog"
            disabled={submitting}
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <fieldset disabled={submitting} className="grid min-w-0 gap-6 p-5 lg:grid-cols-[1fr_1fr]">
          <Field
            id="database-host"
            label="Create on"
            hint="This machine will run the database and store its data."
          >
            <select
              id="database-host"
              className={fieldClassName()}
              value={hostId}
              disabled={submitting}
              onChange={(event) => onHostChange(event.target.value)}
            >
              {hosts.map((host) => (
                <option key={host.id} value={host.id}>
                  {host.name}
                </option>
              ))}
              {!online && (
                <option disabled value={hostId}>
                  Offline
                </option>
              )}
            </select>
          </Field>
          <Field
            id="database-name"
            label="Database name"
            hint="Deployment name shown in ServerMon."
          >
            <input
              id="database-name"
              className={fieldClassName()}
              value={form.name}
              onChange={(event) => onUpdateForm('name', event.target.value)}
              placeholder="Production orders"
              required
            />
          </Field>
          <div className="min-w-0 space-y-4">
            <Field id="database-template" label="Template">
              <select
                id="database-template"
                className={fieldClassName()}
                value={form.templateId}
                onChange={(event) => onUpdateTemplate(event.target.value as DatabaseTemplateId)}
              >
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="database-version" label="Major version">
              <select
                id="database-version"
                className={fieldClassName()}
                value={form.version}
                onChange={(event) => onUpdateForm('version', event.target.value)}
              >
                {databaseTemplateMap[form.templateId].versions.map((version) => (
                  <option key={version} value={version}>
                    {version}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="database-port" label="Host port">
              <DatabasePortInput
                id="database-port"
                port={port}
                value={form.port}
                hostLabel={hostLabel}
                disabled={submitting}
                onChange={(value) => onUpdateForm('port', value)}
              />
            </Field>
          </div>

          <div className="min-w-0 space-y-4">
            <Field id="database-username" label="Username">
              <input
                id="database-username"
                className={fieldClassName()}
                value={form.username}
                onChange={(event) => onUpdateForm('username', event.target.value)}
                required
              />
            </Field>
            <Field id="database-password" label="Password">
              <div className="flex flex-wrap gap-2">
                <input
                  id="database-password"
                  minLength={12}
                  maxLength={255}
                  autoComplete="new-password"
                  className={fieldClassName() + ' min-w-0 sm:flex-1'}
                  type={revealedPassword ? 'text' : 'password'}
                  value={form.password}
                  onChange={(event) => onUpdateForm('password', event.target.value)}
                  required
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={revealedPassword ? 'Hide password' : 'Show password'}
                  onClick={onTogglePassword}
                >
                  {revealedPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onUpdateForm('password', randomPassword())}
                >
                  Generate
                </Button>
              </div>
            </Field>
            <Field
              id="database-initial-db"
              label="Initial database"
              hint="Default database in the application connection string."
            >
              <input
                id="database-initial-db"
                className={fieldClassName()}
                value={form.databaseName}
                onChange={(event) => onUpdateForm('databaseName', event.target.value)}
                required
              />
            </Field>
          </div>
          <div className="min-w-0 lg:col-span-2">
            <Field
              id="database-data-root"
              label="Data directory"
              hint="Leave blank for the host default, or enter an existing directory that ServerMon can write to. Backups use separate storage."
            >
              <input
                id="database-data-root"
                className={fieldClassName() + ' font-mono'}
                value={form.dataRoot}
                placeholder={root || 'Host default'}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={invalid}
                aria-describedby="database-path-preview"
                onChange={(e) => onUpdateForm('dataRoot', e.target.value)}
              />
            </Field>
            <p id="database-path-preview" className="mt-2 break-all text-xs">
              {invalid ? (
                <span role="alert" className="text-destructive">
                  {dataRootMessage}
                </span>
              ) : (
                <>
                  <span className="font-medium">{hostLabel}</span> ·{' '}
                  <code>{parent ? parent + '/<instance-id>/data' : 'Host default'}</code>
                </>
              )}
            </p>
          </div>
          <div className="lg:col-span-2 grid gap-3 sm:grid-cols-3">
            {(['memoryMb', 'cpus', 'backupHours'] as const).map((field, index) => (
              <Field
                key={field}
                id={field}
                label={['Memory limit (MiB)', 'CPU limit', 'Backup interval (hours)'][index]}
                hint={
                  field === 'backupHours'
                    ? '0 turns scheduling off. Requires configured backup storage.'
                    : undefined
                }
              >
                <input
                  className={fieldClassName()}
                  type="number"
                  id={field}
                  min={[512, 0.25, 0][index]}
                  max={[1048576, 256, 168][index]}
                  step={field === 'cpus' ? 0.25 : 1}
                  required
                  value={form[field]}
                  onChange={(e) => onUpdateForm(field, e.target.value)}
                />
              </Field>
            ))}
          </div>

          <section
            className="min-w-0 space-y-4 border-t border-border pt-5 lg:col-span-2"
            aria-label="Network access"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Network access</h3>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  disabled={!gateway && !publish}
                  checked={publish}
                  onChange={(e) => setPublish(e.target.checked)}
                />
                Publish through hub
              </label>
            </div>
            <p className="text-sm text-muted-foreground">
              {publish
                ? 'ServerMon will deploy the database, verify the TLS login and create an encrypted backup before publishing.'
                : 'TLS required · Private on ' + hostLabel + ' · 127.0.0.1:' + form.port}
            </p>
            {!gateway && (
              <p className="text-sm text-warning">
                Configure the database gateway on the hub to publish a public endpoint.
              </p>
            )}
            <Field
              id="db-certificate-host"
              label="Endpoint DNS name"
              hint={
                publish
                  ? 'Point this hostname at the hub before continuing.'
                  : 'Optional. Reserve a hostname in the private certificate for later publication.'
              }
            >
              <input
                id="db-certificate-host"
                className={fieldClassName()}
                required={publish}
                placeholder="orders.db.example.com"
                value={form.publicHost}
                onChange={(e) => onUpdateForm('publicHost', e.target.value)}
              />
            </Field>
            {publish && (
              <div className="grid min-w-0 items-start gap-4 text-sm sm:grid-cols-2">
                <EndpointFields defaultFirewall draft={draft} templateId={form.templateId} />
              </div>
            )}
          </section>
        </fieldset>
        <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-card px-5 py-4">
          {error && (
            <p role="alert" className="mr-auto min-w-0 break-words text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={invalid || !canSubmit} loading={submitting}>
            {publish ? 'Create and publish' : 'Create Database'}
          </Button>
        </div>
      </form>
    </div>
  );
}
