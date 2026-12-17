import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DatabasesPage from './DatabasesPage';

describe('DatabasesPage', () => {
  const writeText = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ databases: [], available: true, port: 5432 }),
    } as Response);
  });

  it('creates and publishes through the hub only after checking the selected host and access rules', async () => {
    const nodeId = 'b'.repeat(24);
    let created: unknown, probe: unknown;
    global.fetch = vi.fn().mockImplementation(async (url, init) => {
      if (url.includes('/port?')) {
        const body = JSON.parse(init.body);
        if (body.action === 'gateway-port') probe = { url, body };
        return Response.json({ port: body.port ?? 15432, available: true });
      }
      if (init?.method === 'POST') {
        created = { url, body: JSON.parse(init.body) };
        return Response.json({ database: { id: 'd'.repeat(24) } });
      }
      return Response.json({
        gateway: true,
        databases: [],
        targets: [{ id: nodeId, name: 'Legion' }],
      });
    });
    render(<DatabasesPage initialTarget={nodeId} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New Database' }));
    const dialog = within(screen.getByRole('dialog', { name: 'New Database' }));
    await dialog.findByText(/Port 5432 is available/);
    const fill = (label: string, value: string) =>
      fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    fill('Database name', 'Orders');
    fill('Password', 'temporary-test-password');
    expect(dialog.queryByLabelText('Hub TCP port')).toBeNull();
    fireEvent.click(dialog.getByLabelText('Publish through hub'));
    expect(dialog.getByLabelText(/Manage the hub firewall/)).toBeChecked();
    const submit = dialog.getByRole('button', { name: 'Create and publish' });
    fill('Endpoint DNS name', 'orders.example.com');
    fill('Allowed client CIDRs', '0.0.0.0/0');
    expect(submit).toBeDisabled();
    fill('Allowed client CIDRs', '192.0.2.1/32');
    fireEvent.click(dialog.getAllByRole('button', { name: 'Get a port' })[1]);
    await dialog.findByText(/Port 15432 is available/);
    expect(probe).toEqual({
      url: '/api/modules/databases/port?nodeId=' + nodeId,
      body: { action: 'gateway-port', templateId: 'postgres', hostPort: 5432 },
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(dialog.getByLabelText('Allow all clients'));
    fireEvent.click(submit);
    expect(confirm).toHaveBeenCalledOnce();
    expect(created).toBeUndefined();
    confirm.mockRestore();
    fireEvent.click(dialog.getByLabelText('Allow all clients'));
    fireEvent.click(submit);
    await waitFor(() =>
      expect(created).toMatchObject({
        url: '/api/modules/databases?nodeId=' + nodeId,
        body: {
          publicHost: 'orders.example.com',
          publicRoute: false,
          endpoint: {
            port: 15432,
            cidrs: ['192.0.2.1/32'],
            tlsMode: 'letsencrypt',
            manageFirewall: true,
          },
        },
      })
    );
  });

  it.each([
    ['check', 'succeeded', 'check succeeded', 'Health check passed'],
    ['check', 'succeeded', 'check completed', 'Health check passed'],
    ['check', 'running', 'Checking check', 'Health check in progress'],
    ['backup', 'queued', 'backup queued', 'Backup queued'],
    ['backup', 'succeeded', 'backup succeeded', 'Backup completed'],
    ['renew', 'running', 'Preparing private listener', 'Preparing private listener'],
    ['dropReader', 'failed', 'dropReader failed', 'Read-only account removal failed'],
    ['restore', 'interrupted', 'restore interrupted', 'Restore interrupted'],
    ['check', 'failed', 'Checking check failed. Login refused', 'Health check failed'],
    ['deploy', 'failed', 'Preparing private listener failed. Port in use.', 'Deployment failed'],
  ])(
    'explains %s %s without repeating the worker stage %s',
    async (action, state, stage, label) => {
      const checkedAt = '2026-01-02T10:02:00Z';
      global.fetch = vi.fn().mockResolvedValue(
        Response.json({
          databases: [
            {
              id: 'db-1',
              name: 'Orders',
              status: 'running',
              connection: { maskedUri: 'mongodb://localhost' },
              observed: { healthy: true, checkedAt },
              operation: { action, state, stage, updatedAt: '2026-01-02T10:03:00Z' },
            },
          ],
        })
      );
      render(<DatabasesPage />);
      const result = await screen.findByRole(
        state === 'failed' || state === 'interrupted' ? 'alert' : 'status'
      );
      expect(result).toHaveTextContent(label);
      expect(result).not.toHaveTextContent(/succeeded|Checking check|dropReader| · /);
      if (action === 'check' && state === 'succeeded')
        expect(result.querySelector('time')).toHaveAttribute('datetime', checkedAt);
      if (stage.includes('Login refused')) expect(result).toHaveTextContent('Login refused');
      if (action === 'deploy') {
        expect(result).toHaveTextContent('Preparing private listener — Port in use.');
        expect(result.textContent?.match(/failed/g)).toHaveLength(1);
      }
    }
  );

  it.each(['stopped', 'unknown', 'failed'])(
    'does not show a passed health check when the database is %s',
    async (status) => {
      global.fetch = vi.fn().mockResolvedValue(
        Response.json({
          databases: [
            {
              id: 'db-1',
              name: 'Orders',
              status,
              connection: { maskedUri: 'mongodb://localhost' },
              observed: { healthy: status === 'unknown', checkedAt: '2026-01-02T10:04:00Z' },
              operation: {
                action: 'check',
                state: 'succeeded',
                stage: 'check succeeded',
                updatedAt: '2026-01-02T10:03:00Z',
              },
            },
          ],
        })
      );
      render(<DatabasesPage />);
      await screen.findByText('Orders');
      expect(screen.queryByText(/succeeded|Health check passed/)).toBeNull();
      if (status === 'failed')
        expect(screen.getByRole('alert')).toHaveTextContent('Health check failed');
    }
  );

  it('keeps the private MongoDB shell command separate from the public URI and terminal command', async () => {
    const nodeId = 'b'.repeat(24);
    const cli =
      "mongosh --host '127.0.0.1' --port 41369 --username 'servermon' --authenticationDatabase admin --tls --tlsCAFile ca.crt 'orders' --password";
    const database = {
      id: 'db-1',
      name: 'Orders',
      templateId: 'mongo',
      databaseName: 'orders',
      username: 'servermon',
      status: 'running',
      port: 41369,
      revision: 1,
      securityNotes: [],
      logs: [],
      connection: { maskedUri: 'mongodb://localhost', cli },
      endpoint: {
        host: 'orders.example.com',
        port: 27017,
        status: 'listening',
        connections: 0,
        tlsMode: 'letsencrypt',
        cidrs: ['192.0.2.1/32'],
      },
    };
    global.fetch = vi
      .fn()
      .mockImplementation(async (url: string) =>
        Response.json(
          url.includes('/db-1')
            ? { ca: 'test-ca', backups: [] }
            : { gateway: true, targets: [{ id: nodeId, name: 'Legion' }], databases: [database] }
        )
      );
    render(<DatabasesPage initialTarget={nodeId} />);
    await screen.findByText('Orders');
    fireEvent.click(screen.getByRole('button', { name: 'Expand Orders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Network & TLS' }));
    const copy = (label: string) =>
      fireEvent.click(screen.getByRole('button', { name: 'Copy ' + label }));
    copy('public connection string');
    expect(writeText).toHaveBeenLastCalledWith(
      'mongodb://servermon@orders.example.com/orders?authSource=admin&tls=true'
    );
    const publicSection = screen.getByRole('region', { name: 'Public endpoint' });
    expect(within(publicSection).queryByText(/Download private CA/)).toBeNull();
    expect(within(publicSection).getByText(/No external TCP connection/)).toBeVisible();
    const confirmFirewall = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(within(publicSection).getByRole('button', { name: 'Open in UFW' }));
    expect(confirmFirewall).toHaveBeenCalledWith(
      expect.stringContaining('27017 on the hub for 192.0.2.1/32')
    );
    confirmFirewall.mockRestore();
    fireEvent.click(screen.getByText('Connect from a terminal'));
    copy('public command');
    expect(writeText).toHaveBeenLastCalledWith(
      "mongosh --host 'orders.example.com' --port 27017 --username 'servermon' --authenticationDatabase admin --tls 'orders' --password"
    );
    fireEvent.click(screen.getByText('Private connection'));
    expect(await screen.findByText(/Run this command on Legion/)).toBeVisible();
    expect(
      await screen.findByRole('link', { name: 'Download private CA certificate' })
    ).toHaveAttribute('download', 'ca.crt');
    copy('private command');
    expect(writeText).toHaveBeenLastCalledWith(cli);
    await waitFor(() => expect(screen.getAllByText('Copied')).toHaveLength(3));
  });

  it('opens a database creation modal with templates, credentials, storage, and exposure settings', async () => {
    render(<DatabasesPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'New Database' }));
    const dialog = screen.getByRole('dialog', { name: 'New Database' });

    const storage = within(dialog).getByLabelText('Data directory');
    expect(storage).toHaveValue('');
    fireEvent.change(storage, { target: { value: '/data/../etc' } });
    expect(within(dialog).getByRole('button', { name: 'Create Database' })).toBeDisabled();
    fireEvent.change(storage, { target: { value: '/data/' } });
    expect(within(dialog).getByText('/data/<instance-id>/data')).toBeVisible();
    await within(dialog).findByText(/Port 5432 is available/);
    expect(within(dialog).getByRole('button', { name: 'Create Database' })).toBeEnabled();
    expect(within(dialog).getByLabelText('Template')).toHaveValue('postgres');
    expect(within(dialog).getByLabelText('Major version')).toBeTruthy();
    expect(within(dialog).getByLabelText('Database name')).toBeTruthy();
    expect(within(dialog).getByLabelText('Username')).toBeTruthy();
    expect(within(dialog).getByLabelText('Password')).toBeTruthy();
    expect(within(dialog).getByLabelText('Host port')).toBeTruthy();
    expect(within(dialog).getByText(/TLS required/i)).toBeTruthy();
    expect(within(dialog).queryByLabelText('Public route')).toBeNull();
    expect(within(dialog).getByLabelText('Endpoint DNS name')).toBeTruthy();
  });

  it('submits private server and future certificate hostname to the API', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ databases: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ port: 27018, available: true }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ database: { id: 'db-1', name: 'Public Mongo' } }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ databases: [] }),
      } as Response);

    render(<DatabasesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'New Database' }));
    const dialog = screen.getByRole('dialog', { name: 'New Database' });

    fireEvent.change(within(dialog).getByLabelText('Data directory'), {
      target: { value: '/data' },
    });
    fireEvent.change(within(dialog).getByLabelText('Template'), { target: { value: 'mongo' } });
    fireEvent.change(within(dialog).getByLabelText('Database name'), {
      target: { value: 'Public Mongo' },
    });
    fireEvent.change(within(dialog).getByLabelText('Username'), { target: { value: 'root' } });
    fireEvent.change(within(dialog).getByLabelText('Password'), {
      target: { value: 'long-mongo-pass' },
    });
    fireEvent.change(within(dialog).getByLabelText('Initial database'), {
      target: { value: 'appdb' },
    });
    fireEvent.change(within(dialog).getByLabelText('Host port'), { target: { value: '27018' } });
    fireEvent.change(within(dialog).getByLabelText('Endpoint DNS name'), {
      target: { value: 'db.example.org' },
    });

    await within(dialog).findByText(/Port 27018 is available/);
    fireEvent.click(within(dialog).getByRole('button', { name: /create database/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(4));
    const body = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[2][1].body);
    expect(body).toMatchObject({
      templateId: 'mongo',
      name: 'Public Mongo',
      username: 'root',
      password: 'long-mongo-pass',
      databaseName: 'appdb',
      port: 27018,
      publicRoute: false,
      sslMode: 'require',
      publicHost: 'db.example.org',
      dataRoot: '/data',
    });
  });

  it('shows the selected Fleet host default without submitting an override', async () => {
    const id = 'a'.repeat(24);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        databases: [],
        targets: [{ id, name: 'Fleet 01' }],
        defaultDataRoot: '/mnt/ssd',
        port: 5432,
        available: true,
      }),
    } as Response);
    render(<DatabasesPage initialTarget={id} />);
    await screen.findByRole('option', { name: 'Fleet 01' });
    fireEvent.click(screen.getByRole('button', { name: 'New Database' }));
    expect(screen.getByLabelText('Data directory')).toHaveAttribute('placeholder', '/mnt/ssd');
    expect(screen.getByText('/mnt/ssd/<instance-id>/data')).toBeVisible();
    await screen.findByText(/Port 5432 is available on Fleet 01/);
    fireEvent.submit(screen.getByRole('dialog'));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(4));
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[2];
    expect(url).toContain('nodeId=' + id);
    expect(JSON.parse(init.body)).not.toHaveProperty('dataRoot');
  });
  it('ignores stale suggestions on machine changes and offers a retry after a failed check', async () => {
    const id = 'a'.repeat(24);
    let resolveSuggestion!: (value: Response) => void;
    const suggestion = new Promise<Response>((resolve) => {
      resolveSuggestion = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          databases: [],
          localMachine: 'Ultron',
          targets: [{ id, name: 'Legion' }],
          defaultDataRoot: '/fleet',
        })
      )
      .mockReturnValueOnce(suggestion)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        Response.json({ port: 5432, available: true, defaultDataRoot: '/local' })
      );
    global.fetch = fetchMock;
    render(<DatabasesPage initialTarget={id} />);
    await screen.findByRole('option', { name: 'Legion' });
    fireEvent.click(screen.getByRole('button', { name: 'New Database' }));
    expect(screen.getByLabelText('Create on')).toHaveValue(id);
    fireEvent.click(screen.getByRole('button', { name: 'Get a port' }));
    expect(fetchMock.mock.calls[1][0]).toBe('/api/modules/databases/port?nodeId=' + id);
    fireEvent.change(screen.getByLabelText('Create on'), { target: { value: 'hub' } });
    expect(screen.getByLabelText('Data directory')).not.toHaveAttribute('placeholder', '/fleet');
    resolveSuggestion(Response.json({ port: 55555, available: true }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByLabelText('Host port')).toHaveValue(5432);
    expect(screen.getByRole('button', { name: 'Create Database' })).toBeDisabled();
    fireEvent.click(retry);
    await screen.findByText(/Port 5432 is available on Ultron/);
    expect(screen.getByLabelText('Data directory')).toHaveAttribute('placeholder', '/local');
    expect(fetchMock.mock.calls[3][0]).toBe('/api/modules/databases/port?nodeId=hub');
    fireEvent.change(screen.getByLabelText('Host port'), { target: { value: '65536' } });
    expect(screen.getByRole('button', { name: 'Create Database' })).toBeDisabled();
    expect(screen.getByText(/Enter a port/)).toBeVisible();
  });

  it('renders database details with masked connection string and deploy controls', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        databases: [
          {
            id: 'db-1',
            name: 'Main Postgres',
            slug: 'main-postgres',
            templateId: 'postgres',
            version: '17',
            image: 'postgres:17',
            host: '127.0.0.1',
            port: 5432,
            internalPort: 5432,
            username: 'servermon',
            databaseName: 'servermon',
            dataPath: '/var/lib/servermon/databases/main-postgres/data',
            publicRoute: false,
            bindAddress: '127.0.0.1',
            sslMode: 'disable',
            restartPolicy: 'unless-stopped',
            status: 'draft',
            connection: {
              maskedUri: 'postgresql://servermon:********@127.0.0.1:5432/servermon',
              cli: 'psql "postgresql://servermon:********@127.0.0.1:5432/servermon"',
            },
            securityNotes: [],
            logs: [],
          },
        ],
      }),
    } as Response);

    render(<DatabasesPage />);
    await screen.findByText('Main Postgres');

    expect(screen.getByText('/var/lib/servermon/databases/main-postgres/data')).toBeTruthy();
    expect(
      screen.getByText('postgresql://servermon:********@127.0.0.1:5432/servermon')
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deploy Main Postgres' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Copy connection string for Main Postgres' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Expand Main Postgres' })).toBeTruthy();
    expect(screen.queryByText('Activity')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand Main Postgres' }));

    expect(screen.getByText('Activity')).toBeTruthy();
    expect(screen.getAllByText('No deployment activity yet.').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Collapse Main Postgres' })).toBeTruthy();
  });

  it('shows a one-click explore action beside database runtime controls', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        databases: [
          {
            id: 'db-1',
            name: 'Main Mongo',
            slug: 'main-mongo',
            templateId: 'mongo',
            version: '8',
            image: 'mongo:8',
            host: '127.0.0.1',
            port: 27017,
            internalPort: 27017,
            username: 'root',
            databaseName: 'appdb',
            dataPath: '/var/lib/servermon/databases/main-mongo/data',
            publicRoute: false,
            bindAddress: '127.0.0.1',
            sslMode: 'disable',
            restartPolicy: 'unless-stopped',
            status: 'running',
            connection: {
              maskedUri: 'mongodb://root:********@127.0.0.1:27017/appdb?authSource=admin',
              cli: 'mongodb://root:********@127.0.0.1:27017/appdb?authSource=admin',
            },
            explorer: { status: 'stopped', kind: 'mongo-express' },
            securityNotes: [],
            logs: [],
          },
        ],
      }),
    } as Response);

    render(<DatabasesPage />);
    await screen.findByText('Main Mongo');

    const explore = screen.getByRole('link', { name: 'Explore Main Mongo' });
    expect(explore).toHaveAttribute('href', '/databases/explore/db-1');
  });

  it('keeps database runtime actions touch-friendly on mobile', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        databases: [
          {
            id: 'db-1',
            name: 'Main Mongo',
            slug: 'main-mongo',
            templateId: 'mongo',
            version: '8',
            image: 'mongo:8',
            host: '127.0.0.1',
            port: 27017,
            internalPort: 27017,
            username: 'root',
            databaseName: 'appdb',
            dataPath: '/var/lib/servermon/databases/main-mongo/data',
            publicRoute: false,
            bindAddress: '127.0.0.1',
            sslMode: 'disable',
            restartPolicy: 'unless-stopped',
            status: 'running',
            connection: {
              maskedUri: 'mongodb://root:********@127.0.0.1:27017/appdb?authSource=admin',
              cli: 'mongodb://root:********@127.0.0.1:27017/appdb?authSource=admin',
            },
            explorer: { status: 'stopped', kind: 'mongo-express' },
            securityNotes: [],
            logs: [],
          },
        ],
      }),
    } as Response);

    render(<DatabasesPage />);
    await screen.findByText('Main Mongo');

    const deploy = screen.getByRole('button', { name: 'Deploy Main Mongo' });
    const explore = screen.getByRole('link', { name: 'Explore Main Mongo' });
    const stop = screen.getByRole('button', { name: 'Stop' });

    for (const action of [deploy, explore, stop]) {
      expect(action).toHaveClass('h-11');
      expect(action).toHaveClass('w-full');
      expect(action).toHaveClass('sm:h-8');
      expect(action).toHaveClass('sm:w-auto');
    }
  });

  it('copies the masked connection string from an explicit copy action', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        databases: [
          {
            id: 'db-1',
            name: 'Main Postgres',
            slug: 'main-postgres',
            templateId: 'postgres',
            version: '17',
            image: 'postgres:17',
            host: '127.0.0.1',
            port: 5432,
            internalPort: 5432,
            username: 'servermon',
            databaseName: 'servermon',
            dataPath: '/var/lib/servermon/databases/main-postgres/data',
            publicRoute: false,
            bindAddress: '127.0.0.1',
            sslMode: 'disable',
            restartPolicy: 'unless-stopped',
            status: 'running',
            connection: {
              maskedUri: 'postgresql://servermon:********@127.0.0.1:5432/servermon',
              cli: 'psql "postgresql://servermon:********@127.0.0.1:5432/servermon"',
            },
            securityNotes: [],
            logs: [],
          },
        ],
      }),
    } as Response);

    render(<DatabasesPage />);
    await screen.findByText('Main Postgres');

    fireEvent.click(
      screen.getByRole('button', { name: 'Copy connection string for Main Postgres' })
    );

    expect(writeText).toHaveBeenCalledWith(
      'postgresql://servermon:********@127.0.0.1:5432/servermon'
    );
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('shows deployment activity immediately after deploy is clicked', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          databases: [
            {
              id: 'db-1',
              name: 'Main Mongo',
              slug: 'main-mongo',
              templateId: 'mongo',
              version: '8',
              image: 'mongo:8',
              host: '127.0.0.1',
              port: 27017,
              internalPort: 27017,
              username: 'root',
              databaseName: 'defaultdb',
              dataPath: '/var/lib/servermon/databases/main-mongo/data',
              publicRoute: false,
              bindAddress: '127.0.0.1',
              sslMode: 'disable',
              restartPolicy: 'unless-stopped',
              status: 'draft',
              connection: {
                maskedUri: 'mongodb://root:********@127.0.0.1:27017/defaultdb?authSource=admin',
                cli: 'mongodb://root:********@127.0.0.1:27017/defaultdb?authSource=admin',
              },
              securityNotes: [],
              logs: [],
            },
          ],
        }),
      } as Response)
      .mockImplementationOnce(() => new Promise(() => undefined));

    render(<DatabasesPage />);
    await screen.findByText('Main Mongo');

    fireEvent.click(screen.getByRole('button', { name: 'Deploy Main Mongo' }));

    expect(
      (await screen.findAllByText(/Deploy request sent to ServerMon/i)).length
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/Pulling the Docker image/i)).toBeNull();
    expect(screen.getByText('Deploying')).toBeTruthy();
  });
});
