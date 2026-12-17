import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PublishEndpointForm } from './PublishEndpointForm';

const props = {
  database: { id: 'a'.repeat(24), templateId: 'mongo' as const },
  target: 'b'.repeat(24),
  host: 'mongo.example.com',
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('checks a Fleet database on the hub, blocks busy ports and publishes a suggested port', async () => {
  const onPublish = vi.fn();
  const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
    const { port } = JSON.parse(init.body);
    return Response.json({ port: port ?? 15432, available: port !== 27017 });
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<PublishEndpointForm {...props} onPublish={onPublish} />);
  const publish = screen.getByText('Publish through hub');
  const input = screen.getByLabelText('Hub TCP port');
  expect(publish).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Allowed client CIDRs'), {
    target: { value: '192.0.2.1/32, 192.0.2.2/32' },
  });
  expect(publish).toBeEnabled();
  fireEvent.change(input, { target: { value: '900' } });
  expect(screen.getByText(/1024 to 65535/)).toBeVisible();
  expect(publish).toBeDisabled();
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '27017' } });
  expect(publish).toBeDisabled();
  expect(await screen.findByText(/in use or reserved/)).toBeVisible();
  expect(publish).toBeDisabled();
  expect(fetchMock.mock.calls[0][0]).toBe(
    '/api/modules/databases/' + props.database.id + '/action?nodeId=' + props.target
  );
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
    action: 'gateway-port',
    port: 27017,
  });
  fireEvent.click(screen.getByText('Get a port'));
  expect(await screen.findByText('Port 15432 is available on the hub.')).toBeVisible();
  expect(input).toHaveValue(15432);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ action: 'gateway-port' });
  fireEvent.click(publish);
  await waitFor(() =>
    expect(onPublish).toHaveBeenCalledWith({
      host: props.host,
      tlsMode: 'letsencrypt',
      port: 15432,
      cidrs: ['192.0.2.1/32', '192.0.2.2/32'],
    })
  );
});
it('requires a fresh confirmation and omits hidden CIDRs when allowing all clients', () => {
  const onPublish = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<PublishEndpointForm {...props} onPublish={onPublish} />);
  const checkbox = screen.getByLabelText('Allow all clients');
  const cidrs = screen.getByLabelText('Allowed client CIDRs');
  const publish = screen.getByText('Publish through hub');
  expect(checkbox).not.toBeChecked();
  const ufw = screen.getByLabelText(/Manage the hub firewall/);
  expect(ufw).not.toBeChecked();
  fireEvent.click(ufw);
  fireEvent.change(cidrs, { target: { value: '192.0.2.3/32' } });
  fireEvent.click(checkbox);
  expect(cidrs).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('attempt to sign in');
  fireEvent.click(publish);
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(props.host));
  expect(onPublish).not.toHaveBeenCalled();
  fireEvent.click(checkbox);
  expect(cidrs).toHaveValue('192.0.2.3/32');
  fireEvent.click(checkbox);
  fireEvent.click(publish);
  expect(onPublish).toHaveBeenCalledWith({
    host: props.host,
    tlsMode: 'letsencrypt',
    manageFirewall: true,
    allowAll: true,
    cidrs: [],
  });
});
it('never restores unrestricted access automatically and lets failed checks retry', async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(Response.json({ port: 5432, available: true }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <PublishEndpointForm
      {...props}
      saved={{
        host: props.host,
        port: 5432,
        status: 'offline',
        allowAll: true,
        cidrs: [],
        connections: 0,
      }}
      onPublish={vi.fn()}
    />
  );
  expect(screen.getByLabelText('Allow all clients')).not.toBeChecked();
  fireEvent.click(await screen.findByText('Retry'));
  expect(await screen.findByText(/5432 is available on the hub/)).toBeVisible();
  expect(screen.getByText('Publish through hub')).toBeDisabled();
});
