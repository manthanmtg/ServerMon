import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EndpointConfig } from './EndpointConfig';
import type { EndpointCreateRequest } from '../../types';

const baseForm: EndpointCreateRequest = {
  name: 'Demo endpoint',
  method: 'POST',
  endpointType: 'webhook',
  auth: 'public',
  tags: ['prod'],
  enabled: true,
};

describe('EndpointConfig', () => {
  it('stacks execution strategy options on narrow viewports', () => {
    render(
      <EndpointConfig form={baseForm} onUpdateForm={vi.fn()} autoSlugRef={{ current: true }} />
    );

    const strategyGroup = screen.getByRole('button', { name: 'webhook' }).parentElement;

    expect(strategyGroup).toHaveClass('grid-cols-1');
    expect(strategyGroup).toHaveClass('sm:grid-cols-3');
    expect(strategyGroup?.className).not.toContain('grid-cols-3 ');
  });

  it('uses semantic theme tokens and accessible form controls', () => {
    const { container } = render(
      <EndpointConfig form={baseForm} onUpdateForm={vi.fn()} autoSlugRef={{ current: true }} />
    );

    expect(container.innerHTML).not.toMatch(/bg-white|hover:bg-white/);
    expect(screen.getByLabelText('Endpoint Slug')).toHaveAttribute('id', 'endpoint-config-slug');
    expect(screen.getByLabelText('Description')).toHaveAttribute(
      'id',
      'endpoint-config-description'
    );
    expect(screen.getByLabelText('Taxonomy Tags')).toHaveAttribute('id', 'endpoint-config-tags');
    expect(screen.getByTestId('method-POST')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'webhook' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('switch', { name: 'Active Deployment' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByRole('switch', { name: 'Active Deployment' })).toHaveClass('min-h-[44px]');
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAttribute('type', 'button');
    }
  });

  it('wires tag add/remove and active deployment toggle actions', () => {
    const onUpdateForm = vi.fn();
    render(
      <EndpointConfig form={baseForm} onUpdateForm={onUpdateForm} autoSlugRef={{ current: true }} />
    );

    const tagInput = screen.getByLabelText('Taxonomy Tags');
    fireEvent.change(tagInput, { target: { value: 'billing' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag prod' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Active Deployment' }));

    expect(onUpdateForm).toHaveBeenCalledWith('tags', ['prod', 'billing']);
    expect(onUpdateForm).toHaveBeenCalledWith('tags', []);
    expect(onUpdateForm).toHaveBeenCalledWith('enabled', false);
  });
});
