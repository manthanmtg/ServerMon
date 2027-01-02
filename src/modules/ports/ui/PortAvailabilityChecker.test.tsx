import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PortAvailabilityChecker } from './PortAvailabilityChecker';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function portCheckResponse(port: number, available: boolean): Response {
  return {
    ok: true,
    json: async () => ({ port, available }),
  } as Response;
}

describe('PortAvailabilityChecker', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('keeps the result for the latest port when an older check finishes later', async () => {
    vi.useFakeTimers();
    const staleResponse = deferred<Response>();
    const freshResponse = deferred<Response>();
    global.fetch = vi
      .fn()
      .mockImplementationOnce(() => staleResponse.promise)
      .mockImplementationOnce(() => freshResponse.promise);

    render(<PortAvailabilityChecker />);
    const input = screen.getByRole('spinbutton', { name: 'Port number' });

    fireEvent.change(input, { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    fireEvent.change(input, { target: { value: '8080' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    await act(async () => {
      freshResponse.resolve(portCheckResponse(8080, true));
    });
    expect(screen.getByText('Port 8080 is available')).toBeInTheDocument();

    await act(async () => {
      staleResponse.resolve(portCheckResponse(80, false));
    });
    expect(screen.getByText('Port 8080 is available')).toBeInTheDocument();
    expect(screen.queryByText('Port 80 is in use')).not.toBeInTheDocument();
  });

  it('rejects fractional ports without checking a truncated value', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn();
    render(<PortAvailabilityChecker />);
    const input = screen.getByRole('spinbutton', { name: 'Port number' });
    fireEvent.change(input, { target: { value: '80.5' } });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('times out a stalled check and allows a retry', async () => {
    vi.useFakeTimers();
    global.fetch = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(portCheckResponse(8080, true));
    render(<PortAvailabilityChecker />);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Port number' }), {
      target: { value: '8080' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const signal = vi.mocked(global.fetch).mock.calls[0][1]?.signal;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(signal?.aborted).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent('Port check timed out');
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await act(async () => {});
    expect(screen.getByText('Port 8080 is available')).toBeInTheDocument();
  });

  it('does not repeat a manual check when the automatic check delay expires', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn().mockResolvedValue(portCheckResponse(8080, true));

    render(<PortAvailabilityChecker />);
    const input = screen.getByRole('spinbutton', { name: 'Port number' });

    fireEvent.change(input, { target: { value: '8080' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports malformed successful responses instead of displaying a port result', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ port: 3000, available: 'false' }),
    });

    render(<PortAvailabilityChecker />);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Port number' }), {
      target: { value: '3000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The port check service returned an unexpected response.'
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check' })).not.toHaveAttribute('aria-busy');
  });

  it('exposes accessible error, loading, and status semantics', async () => {
    const pending = deferred<Response>();
    global.fetch = vi.fn().mockImplementationOnce(() => pending.promise);

    render(<PortAvailabilityChecker />);
    const input = screen.getByRole('spinbutton', { name: 'Port number' });

    fireEvent.change(input, { target: { value: '70000' } });
    const validationAlert = screen.getByRole('alert');
    expect(validationAlert).toHaveTextContent('Port must be a whole number between 1 and 65535.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', validationAlert.id);

    fireEvent.change(input, { target: { value: '3000' } });
    expect(input).not.toHaveAttribute('aria-invalid');

    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const busyButton = screen.getByRole('button', { name: 'Checking port availability' });
    expect(busyButton).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      pending.resolve(portCheckResponse(3000, true));
    });

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Port 3000 is available');
    expect(screen.getByRole('button', { name: 'Check' })).not.toHaveAttribute('aria-busy');
  });
});
