import { describe, expect, it } from 'vitest';
import { renderStaticConfig, staticCommands } from './static';

describe('static app configuration', () => {
  it('serves the release on loopback with directory listing and symlinks disabled', () => {
    const config = renderStaticConfig(8912);

    expect(config).toContain('listen 127.0.0.1:8912;');
    expect(config).toContain('root source;');
    expect(config).toContain('index index.html;');
    expect(config).toContain('autoindex off;');
    expect(config).toContain('disable_symlinks on from=$document_root;');
    expect(config).not.toContain('X-ServerMon-Release');
  });

  it('advertises the release when one is provided', () => {
    expect(renderStaticConfig(4000, 'release-123')).toContain(
      'add_header X-ServerMon-Release release-123 always;'
    );
  });

  it('starts nginx against the physical release directory', () => {
    expect(staticCommands.start).toContain('$(pwd -P)/../');
    expect(staticCommands.start).toContain('-c static.conf');
  });
});
