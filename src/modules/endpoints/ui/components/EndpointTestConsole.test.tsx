import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EndpointTestConsole } from './EndpointTestConsole';

describe('EndpointTestConsole', () => {
  it('uses semantic theme tokens instead of hardcoded dark colors', () => {
    const { container } = render(
      <EndpointTestConsole
        testBody="{}"
        testResult={{ statusCode: 200, duration: 42, body: '{"ok":true}', headers: {} }}
        testLoading={false}
        showCopyRequestMenu
        copyRequestMenuRef={createRef<HTMLDivElement>()}
        onSetTestBody={vi.fn()}
        onToggleCopyMenu={vi.fn()}
        onClose={vi.fn()}
        onCopySnippet={vi.fn()}
        onCopyResponse={vi.fn()}
        onRun={vi.fn()}
      />
    );

    const html = container.innerHTML;
    expect(container.firstElementChild).toHaveClass('bg-card', 'text-card-foreground');
    expect(html).not.toMatch(/bg-\[#|border-white|text-white|bg-white\//);
    expect(screen.getByRole('button', { name: 'Close test console' })).toHaveClass('min-h-[44px]');
    expect(screen.getByLabelText('Test request payload')).toHaveValue('{}');
  });

  it('wires close, run, and snippet export actions', () => {
    const onClose = vi.fn();
    const onRun = vi.fn();
    const onCopySnippet = vi.fn();

    render(
      <EndpointTestConsole
        testBody=""
        testResult={null}
        testLoading={false}
        showCopyRequestMenu
        copyRequestMenuRef={createRef<HTMLDivElement>()}
        onSetTestBody={vi.fn()}
        onToggleCopyMenu={vi.fn()}
        onClose={onClose}
        onCopySnippet={onCopySnippet}
        onCopyResponse={vi.fn()}
        onRun={onRun}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fire Request' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close test console' }));
    fireEvent.click(screen.getByRole('button', { name: 'cURL command' }));

    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCopySnippet).toHaveBeenCalledWith('curl');
  });
});
