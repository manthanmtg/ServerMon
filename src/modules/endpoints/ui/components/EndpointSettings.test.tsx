import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EndpointSettings } from './EndpointSettings';
import type { CustomEndpointDTO, EndpointCreateRequest } from '../../types';

const baseEndpoint: CustomEndpointDTO = {
  _id: 'ep-1',
  name: 'Demo endpoint',
  slug: 'demo-endpoint',
  method: 'POST',
  endpointType: 'webhook',
  auth: 'public',
  enabled: true,
  timeout: 15000,
  responseHeaders: {},
  tokens: [],
  tags: [],
  executionCount: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const baseForm: EndpointCreateRequest = {
  name: 'Demo endpoint',
  method: 'POST',
  endpointType: 'webhook',
  auth: 'public',
  timeout: 15000,
  responseHeaders: {
    'X-Custom': 'value-1',
  },
};

describe('EndpointSettings', () => {
  it('associates the execution timeout label with the range slider', () => {
    const onUpdateForm = vi.fn();

    render(
      <EndpointSettings
        form={baseForm}
        selectedEndpoint={null}
        selectedId={null}
        isCreating
        onUpdateForm={onUpdateForm}
        onDuplicate={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    const slider = screen.getByLabelText('Execution Timeout');
    expect(slider).toHaveAttribute('type', 'range');
    expect(slider).toHaveAttribute('aria-valuetext', '15 seconds');

    fireEvent.change(slider, { target: { value: '20000' } });
    expect(onUpdateForm).toHaveBeenCalledWith('timeout', 20000);
  });

  it('labels response header inputs and the remove action', () => {
    const onUpdateForm = vi.fn();

    render(
      <EndpointSettings
        form={baseForm}
        selectedEndpoint={null}
        selectedId={null}
        isCreating
        onUpdateForm={onUpdateForm}
        onDuplicate={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Static Egress Headers' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Header name 1' })).toHaveValue('X-Custom');
    expect(screen.getByRole('textbox', { name: 'Header value for X-Custom' })).toHaveValue(
      'value-1'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove header X-Custom' }));
    expect(onUpdateForm).toHaveBeenCalledWith('responseHeaders', {});
  });

  it('disables duplicate when no endpoint id is selected and invokes lifecycle actions when present', () => {
    const onDuplicate = vi.fn();
    const onDelete = vi.fn();

    const { rerender } = render(
      <EndpointSettings
        form={baseForm}
        selectedEndpoint={baseEndpoint}
        selectedId={null}
        isCreating={false}
        onUpdateForm={vi.fn()}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
      />
    );

    expect(screen.getByRole('button', { name: 'DUPLICATE' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'TERMINATE' }));
    expect(onDelete).toHaveBeenCalledWith(baseEndpoint);

    rerender(
      <EndpointSettings
        form={baseForm}
        selectedEndpoint={baseEndpoint}
        selectedId="ep-1"
        isCreating={false}
        onUpdateForm={vi.fn()}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
      />
    );

    const duplicateButton = screen.getByRole('button', { name: 'DUPLICATE' });
    expect(duplicateButton).toBeEnabled();
    fireEvent.click(duplicateButton);
    expect(onDuplicate).toHaveBeenCalledWith('ep-1');
  });
});
