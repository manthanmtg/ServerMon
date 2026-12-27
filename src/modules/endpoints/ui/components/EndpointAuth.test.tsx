import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EndpointCreateRequest, EndpointToken } from '../../types';
import { EndpointAuth } from './EndpointAuth';

const baseForm: EndpointCreateRequest = {
  name: 'Webhook Sync',
  slug: 'webhook-sync',
  method: 'POST',
  endpointType: 'webhook',
  auth: 'token',
};

const sampleToken: EndpointToken = {
  _id: 'tok-1',
  name: 'CI Runner',
  prefix: 'sm_live_abc',
  createdAt: '2026-12-27T12:00:00.000Z',
};

describe('EndpointAuth', () => {
  it('uses semantic theme tokens and accessible touch targets', () => {
    const { container } = render(
      <EndpointAuth
        form={baseForm}
        isCreating={false}
        tokens={[sampleToken]}
        tokensLoading={false}
        newTokenName=""
        generatedToken="sm_secret_123"
        onUpdateForm={vi.fn()}
        onGenerateToken={vi.fn()}
        onRevokeToken={vi.fn()}
        onSetNewTokenName={vi.fn()}
        exampleTab="curl"
        onSetExampleTab={vi.fn()}
        onCopySnippet={vi.fn()}
      />
    );

    const html = container.innerHTML;
    expect(html).not.toMatch(
      /bg-\[#|border-white|bg-white\/|ring-white|text-(blue|purple|orange|green)-400/
    );
    expect(screen.getByRole('button', { name: 'Public' })).toHaveClass('min-h-[44px]');
    expect(screen.getByRole('button', { name: 'Token' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Copy generated token' })).toHaveClass(
      'min-h-[44px]'
    );
    expect(screen.getByRole('button', { name: 'Revoke token CI Runner' })).toHaveClass(
      'min-h-[44px]'
    );
    expect(screen.getByRole('button', { name: 'Copy code snippet' })).toHaveClass('min-h-[44px]');
    expect(screen.getByLabelText('New Access Token')).toHaveAttribute(
      'id',
      'endpoint-new-token-name'
    );
  });

  it('wires auth toggle, token actions, and snippet controls', () => {
    const onUpdateForm = vi.fn();
    const onGenerateToken = vi.fn();
    const onRevokeToken = vi.fn();
    const onSetExampleTab = vi.fn();
    const onCopySnippet = vi.fn();

    render(
      <EndpointAuth
        form={baseForm}
        isCreating={false}
        tokens={[sampleToken]}
        tokensLoading={false}
        newTokenName="Deploy Bot"
        generatedToken={null}
        onUpdateForm={onUpdateForm}
        onGenerateToken={onGenerateToken}
        onRevokeToken={onRevokeToken}
        onSetNewTokenName={vi.fn()}
        exampleTab="fetch"
        onSetExampleTab={onSetExampleTab}
        onCopySnippet={onCopySnippet}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Public' }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke token CI Runner' }));
    fireEvent.click(screen.getByRole('button', { name: 'python' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy code snippet' }));

    expect(onUpdateForm).toHaveBeenCalledWith('auth', 'public');
    expect(onGenerateToken).toHaveBeenCalledTimes(1);
    expect(onRevokeToken).toHaveBeenCalledWith('tok-1');
    expect(onSetExampleTab).toHaveBeenCalledWith('python');
    expect(onCopySnippet).toHaveBeenCalledWith(expect.stringContaining('fetch("'));
  });
});
