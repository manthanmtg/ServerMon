import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChatMessageItem } from './ChatMessageItem';

describe('ChatMessageItem', () => {
  it('renders assistant markdown links with noopener and noreferrer', () => {
    render(
      <ChatMessageItem
        message={{ role: 'assistant', content: '[Docs](https://example.org/docs)' }}
        index={0}
        modelName="demo"
        statusSuffix=""
        canEdit={false}
        onEdit={vi.fn()}
      />
    );
    const link = screen.getByRole('link', { name: 'Docs' });
    expect(link).toHaveAttribute('href', 'https://example.org/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});
