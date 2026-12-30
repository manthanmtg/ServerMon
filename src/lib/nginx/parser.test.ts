import { describe, expect, it } from 'vitest';
import { parseNginxServerBlocks } from './parser';

const certbotConfig = `server {
  server_name api-test.apps.example.com;
  client_max_body_size 32m;

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_read_timeout 60s;
  }

    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/api-test.apps.example.com/fullchain.pem; # managed by Certbot
    ssl_certificate_key /etc/letsencrypt/live/api-test.apps.example.com/privkey.pem; # managed by Certbot
}
server {
    if ($host = api-test.apps.example.com) {
        return 301 https://$host$request_uri;
    } # managed by Certbot

  listen 80;
  server_name api-test.apps.example.com;
    return 404; # managed by Certbot
}`;

describe('parseNginxServerBlocks', () => {
  it('extracts Certbot-modified host details from multiple server blocks', () => {
    const blocks = parseNginxServerBlocks(certbotConfig, '/etc/nginx/servermon/app-test.conf');

    expect(blocks).toHaveLength(2);
    const first = blocks[0];
    const second = blocks[1];
    if (!first || !second) throw new Error('expected parsed server blocks');

    expect(first).toMatchObject({
      sourcePath: '/etc/nginx/servermon/app-test.conf',
      serverNames: ['api-test.apps.example.com'],
      primaryServerName: 'api-test.apps.example.com',
      managed: true,
      loaded: true,
      wildcard: false,
    });
    expect(first.listen?.map((entry) => entry.value)).toContain('443 ssl');
    expect(first.tls).toMatchObject({
      enabled: true,
      certificate: '/etc/letsencrypt/live/api-test.apps.example.com/fullchain.pem',
      certificateKey: '/etc/letsencrypt/live/api-test.apps.example.com/privkey.pem',
      certbotManaged: true,
    });
    expect(first.locations).toEqual([
      expect.objectContaining({
        path: '/',
        proxyPass: 'http://127.0.0.1:8080',
        directives: expect.objectContaining({
          proxy_read_timeout: '60s',
        }),
      }),
    ]);

    expect(second.redirects).toEqual([
      expect.objectContaining({ code: 301, target: 'https://$host$request_uri' }),
      expect.objectContaining({ code: 404 }),
    ]);
  });

  it('marks wildcard server names and keeps direct proxy details', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 80;
        server_name *.apps.example.com;
        location / {
          proxy_pass http://127.0.0.1:9000;
        }
      }`,
      '/etc/nginx/servermon/wildcard.conf'
    );

    if (!block) throw new Error('expected wildcard server block');
    expect(block.wildcard).toBe(true);
    expect(block.primaryServerName).toBe('*.apps.example.com');
    expect(block.locations?.[0]?.proxyPass).toBe('http://127.0.0.1:9000');
  });

  it('ignores server-looking text inside comments and quoted directives', () => {
    const blocks = parseNginxServerBlocks(
      `# server {
       #   server_name commented.example.com;
       # }
       map $http_upgrade $connection_upgrade {
         default upgrade;
         '' close;
         "server { ignored }" close;
       }
       server {
         listen 80 default_server;
         server_name real.example.com;
       }`,
      '/etc/nginx/sites-enabled/default.conf'
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.primaryServerName).toBe('real.example.com');
    expect(blocks[0]?.listen?.[0]).toMatchObject({
      port: 80,
      defaultServer: true,
    });
  });

  it('ignores commented location blocks inside real server blocks', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 443 ssl http2;
        server_name app.example.com;

        # location /old {
        #   proxy_pass http://127.0.0.1:3000;
        # }

        location /live {
          root /srv/app;
        }
      }`,
      '/etc/nginx/servermon/app.conf'
    );

    expect(block?.listen?.[0]).toMatchObject({
      port: 443,
      ssl: true,
      http2: true,
    });
    expect(block?.locations).toHaveLength(1);
    expect(block?.locations?.[0]).toMatchObject({
      path: '/live',
      root: '/srv/app',
    });
  });

  it('ignores location-looking text inside quoted directive values', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 80;
        server_name quoted.example.com;
        add_header X-Debug "location /fake { proxy_pass http://127.0.0.1:1; }";

        location /api {
          proxy_pass http://127.0.0.1:8080;
        }
      }`,
      '/etc/nginx/servermon/quoted.conf'
    );

    expect(block?.locations).toEqual([
      expect.objectContaining({
        path: '/api',
        proxyPass: 'http://127.0.0.1:8080',
      }),
    ]);
  });

  it('returns an empty array when no server blocks are present', () => {
    expect(parseNginxServerBlocks('', '/etc/nginx/conf.d/empty.conf')).toEqual([]);
    expect(
      parseNginxServerBlocks(
        `# comment only\nworker_processes auto;\nhttp { include mime.types; }`,
        '/etc/nginx/nginx.conf'
      )
    ).toEqual([]);
  });

  it('falls back to the filename when server_name is absent or only underscore', () => {
    const blocks = parseNginxServerBlocks(
      `server {
        listen 80;
      }
      server {
        listen 8080;
        server_name _;
      }`,
      '/etc/nginx/sites-enabled/fallback.conf'
    );

    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      id: '/etc/nginx/sites-enabled/fallback.conf::0',
      name: 'fallback.conf',
      managed: false,
      serverNames: [],
      primaryServerName: 'fallback.conf',
    });
    expect(blocks[1]).toMatchObject({
      id: '/etc/nginx/sites-enabled/fallback.conf::1',
      serverNames: ['_'],
      primaryServerName: 'fallback.conf',
    });
  });

  it('picks the first non-underscore name from multiple server_name entries', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 80;
        server_name _ app.example.com www.example.com;
      }`,
      '/etc/nginx/sites-enabled/multi.conf'
    );

    expect(block?.serverNames).toEqual(['_', 'app.example.com', 'www.example.com']);
    expect(block?.primaryServerName).toBe('app.example.com');
  });

  it('records accurate sourceLine numbers across multiple blocks', () => {
    const config = `# header comment

server {
  listen 80;
  server_name first.example.com;
}

server {
  listen 80;
  server_name second.example.com;
}`;
    const blocks = parseNginxServerBlocks(config, '/etc/nginx/conf.d/lines.conf');

    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.sourceLine).toBe(3);
    expect(blocks[1]?.sourceLine).toBe(8);
  });

  it('prefers location proxy_pass over top-level proxy_pass and falls back when absent', () => {
    const blocks = parseNginxServerBlocks(
      `server {
        listen 80;
        server_name top.example.com;
        proxy_pass http://127.0.0.1:4000;
        location /static {
          root /var/www/static;
        }
      }
      server {
        listen 80;
        server_name loc.example.com;
        proxy_pass http://127.0.0.1:4000;
        location /api {
          proxy_pass http://127.0.0.1:5000;
        }
      }`,
      '/etc/nginx/sites-enabled/proxy.conf'
    );

    expect(blocks[0]?.proxyPass).toBe('http://127.0.0.1:4000');
    expect(blocks[1]?.proxyPass).toBe('http://127.0.0.1:5000');
  });

  it('handles escaped quotes inside quoted strings without breaking block matching', () => {
    const blocks = parseNginxServerBlocks(
      `server {
        listen 80;
        server_name escaped.example.com;
        add_header X-Note "value \\"server { fake }\\" end";
        location /ok {
          root /srv/ok;
        }
      }`,
      '/etc/nginx/sites-enabled/escaped.conf'
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.primaryServerName).toBe('escaped.example.com');
    expect(blocks[0]?.locations).toEqual([
      expect.objectContaining({
        path: '/ok',
        root: '/srv/ok',
      }),
    ]);
  });

  it('respects keyword word boundaries for server and location identifiers', () => {
    const blocks = parseNginxServerBlocks(
      `my_server {
        listen 80;
      }
      server {
        listen 80;
        server_tokens off;
        server_name boundary.example.com;
        location_cache /tmp;
        location /real {
          root /srv/real;
        }
      }`,
      '/etc/nginx/sites-enabled/boundary.conf'
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.primaryServerName).toBe('boundary.example.com');
    expect(blocks[0]?.locations).toHaveLength(1);
    expect(blocks[0]?.locations?.[0]?.path).toBe('/real');
  });

  it('strips inline comments while preserving hash characters inside quoted values', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 80; # plain http
        server_name comments.example.com; # primary host
        location / {
          add_header X-Color "#ff00aa"; # hex color
          root /srv/app; # static root
        }
      }`,
      '/etc/nginx/sites-enabled/comments.conf'
    );

    expect(block?.listen?.[0]).toMatchObject({ value: '80', port: 80 });
    expect(block?.serverNames).toEqual(['comments.example.com']);
    expect(block?.locations?.[0]?.directives).toMatchObject({
      add_header: 'X-Color "#ff00aa"',
      root: '/srv/app',
    });
  });

  it('parses IPv4, IPv6, and unix socket listen directives', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 127.0.0.1:8080;
        listen [::]:443 ssl http2 default_server;
        listen unix:/run/nginx.sock;
        server_name listen.example.com;
      }`,
      '/etc/nginx/sites-enabled/listen.conf'
    );

    expect(block?.listen).toEqual([
      { value: '127.0.0.1:8080', port: 8080, ssl: false, http2: false, defaultServer: false },
      {
        value: '[::]:443 ssl http2 default_server',
        port: 443,
        ssl: true,
        http2: true,
        defaultServer: true,
      },
      {
        value: 'unix:/run/nginx.sock',
        port: undefined,
        ssl: false,
        http2: false,
        defaultServer: false,
      },
    ]);
  });

  it('enables tls details from certificate directives even without ssl listen flag', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 8443;
        server_name manual-tls.example.com;
        ssl_certificate /etc/ssl/certs/site.pem;
        ssl_certificate_key /etc/ssl/private/site.key;
      }`,
      '/etc/nginx/sites-enabled/manual-tls.conf'
    );

    expect(block?.sslEnabled).toBe(true);
    expect(block?.tls).toEqual({
      enabled: true,
      certificate: '/etc/ssl/certs/site.pem',
      certificateKey: '/etc/ssl/private/site.key',
      certbotManaged: false,
    });
  });

  it('parses location modifiers and ignores nested if blocks in location directives', () => {
    const [block] = parseNginxServerBlocks(
      `server {
        listen 80;
        server_name mod.example.com;
        location = /health {
          if ($request_method = OPTIONS) {
            return 204;
          }
          proxy_pass http://127.0.0.1:9090;
        }
        location ~* \\.(js|css)$ {
          root /srv/assets;
        }
      }`,
      '/etc/nginx/sites-enabled/modifiers.conf'
    );

    expect(block?.locations).toHaveLength(2);
    expect(block?.locations?.[0]).toMatchObject({
      path: '= /health',
      proxyPass: 'http://127.0.0.1:9090',
      directives: {
        proxy_pass: 'http://127.0.0.1:9090',
      },
    });
    expect(block?.locations?.[1]).toMatchObject({
      path: '~* \\.(js|css)$',
      root: '/srv/assets',
    });
    expect(block?.redirects).toEqual([{ code: 204, target: undefined, raw: 'return 204;' }]);
  });

  it('stops cleanly on unclosed server or location braces', () => {
    expect(parseNginxServerBlocks('server { listen 80;', '/etc/nginx/broken.conf')).toEqual([]);
    expect(
      parseNginxServerBlocks(
        `server {
          listen 80;
          server_name broken-loc.example.com;
          location /broken {
            root /srv/broken;
        }`,
        '/etc/nginx/broken-loc.conf'
      )
    ).toEqual([]);

    const [block] = parseNginxServerBlocks(
      `server {
        listen 80;
        server_name missing-brace.example.com;
        location /broken
      }`,
      '/etc/nginx/missing-brace.conf'
    );

    expect(block?.primaryServerName).toBe('missing-brace.example.com');
    expect(block?.locations).toEqual([]);
  });
});
