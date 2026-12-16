// Keep the same loopback health checks, systemd lifecycle and public TLS proxy as other apps.
// Resolve the physical release path so a later "current" switch cannot change this instance.
export const staticCommands = {
  install: 'true',
  build: 'true',
  start: 'exec nginx -p "$(pwd -P)/../" -c static.conf',
};

export function renderStaticConfig(port: number, releaseId?: string): string {
  return `daemon off;
worker_processes 1;
pid static.pid;
error_log stderr;
events {}
http {
  include /etc/nginx/mime.types;
  default_type application/octet-stream;
  access_log off;
  server {
    listen 127.0.0.1:${port};
    ${releaseId ? 'add_header X-ServerMon-Release ' + releaseId + ' always;' : ''}
    root source;
    index index.html;
    autoindex off;
    disable_symlinks on from=$document_root;
  }
}
`;
}
