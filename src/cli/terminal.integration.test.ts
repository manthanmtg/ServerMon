/** @vitest-environment node */
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node-pty';
import { Server } from 'socket.io';
import WebSocket, { WebSocketServer } from 'ws';
import mongoose from 'mongoose';
import { it, expect, vi } from 'vitest';
import { AgentPtyBridge } from '../lib/fleet/agentPtyBridge';
import { HubTtyBridge } from '../lib/fleet/hubTtyBridge';
import { resolveAgentEndpoint } from '../lib/fleet/resolveAgentEndpoint';
import { CLI_CLIENT_VERSION } from '../lib/cli/contract';

const run = promisify(execFile);

// Exercise the shipped bundle, actual ticket collection, both PTYs and the Fleet
// wire protocol. Only the private FRP port is replaced by a loopback listener.
it.skipIf(process.env.CLI_TERMINAL_DOCKER !== '1')(
  'connects a saved context to the app and a Fleet shell',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'servermon-tty-'));
    const mongo = (
      await run('docker', ['run', '--rm', '-d', '-p', '127.0.0.1::27017', 'mongo:8'])
    ).stdout.trim();
    let io: Server | undefined;
    let agent: AgentPtyBridge | undefined;
    try {
      const port = (await run('docker', ['port', mongo, '27017/tcp'])).stdout
        .trim()
        .split(':')
        .at(-1);
      vi.stubEnv('MONGO_URI', 'mongodb://127.0.0.1:' + port + '/terminal');
      vi.stubEnv('SHELL', '/bin/sh');
      vi.stubEnv('HOME', root);
      const { default: connectDB } = await import('../lib/db');
      await connectDB();
      const { default: Node } = await import('../models/Node');
      const { createManagedCliToken, changeManagedCliToken } =
        await import('../lib/cli/token-store');
      const { redeemTerminalTicket } = await import('../lib/cli/terminal-auth');
      const { POST } = await import('../app/api/cli/v1/terminal/route');
      const { registerCliTerminal } = await import('../lib/cli/terminal-server');
      const { token, metadata } = await createManagedCliToken({
        name: 'Operator',
        lifetimeDays: 30,
        permissions: ['execute'],
      });
      const withoutExecute = await createManagedCliToken({
        name: 'Editor',
        lifetimeDays: 30,
        permissions: ['read', 'write'],
      });
      const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
      await once(wss, 'listening');
      const address = wss.address();
      if (typeof address === 'string' || !address) throw new Error('missing agent address');
      const authToken = 'test-agent';
      agent = new AgentPtyBridge({
        port: address.port,
        authToken,
        wsServerFactory: () => wss,
        ptySpawn: spawn,
      });
      await agent.start();
      const node = await Node.create({
        name: 'Test',
        slug: 'test-node',
        ptyBridge: { port: address.port, authToken },
        proxyRules: [
          {
            name: 'terminal-bridge',
            type: 'tcp',
            localPort: address.port,
            remotePort: address.port,
            enabled: true,
          },
        ],
      });
      const bridge = new HubTtyBridge({
        resolveAgentEndpoint: (id) =>
          resolveAgentEndpoint(id, {
            Node: { findById: (key) => Node.findById(key).select('+ptyBridge.authToken').lean() },
          }),
        wsFactory: (url, _, headers) => new WebSocket(url, { headers }),
      });
      function issue(key: string, input: unknown) {
        return POST(
          new Request('http://localhost/api/cli/v1/terminal', {
            method: 'POST',
            headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
            body: JSON.stringify(input),
          })
        );
      }
      expect((await issue(withoutExecute.token, {})).status).toBe(403);
      expect((await issue(token, { node: 'missing' })).status).toBe(404);
      expect((await issue(token, { shell: '/bin/sh' })).status).toBe(400);
      const first = (await (await issue(token, { node: String(node._id) })).json()).data;
      expect((await redeemTerminalTicket(first))?.nodeId).toBe(String(node._id));
      expect(await redeemTerminalTicket(first)).toBeNull();
      const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const response = await POST(
          new Request('http://localhost' + req.url, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body,
          })
        );
        res.writeHead(response.status, { 'content-type': 'application/json' });
        res.end(await response.text());
      });
      io = new Server(server, { path: '/api/socket' });
      registerCliTerminal(io, bridge, () => 0);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const app = server.address();
      if (!app || typeof app === 'string') throw new Error('missing app address');
      await mkdir(join(root, 'servermon', 'contexts'), { recursive: true });
      await writeFile(
        join(root, 'servermon', 'contexts', 'test.json'),
        JSON.stringify({ server: 'http://127.0.0.1:' + app.port, token })
      );
      for (const target of [[], ['--node', 'test-node']]) {
        const child = spawn(
          process.execPath,
          [
            'public/cli/servermon-' + CLI_CLIENT_VERSION + '.mjs',
            '--context',
            'test',
            'terminal',
            ...target,
          ],
          {
            cols: 90,
            rows: 32,
            env: {
              PATH: process.env.PATH,
              HOME: root,
              XDG_CONFIG_HOME: root,
              TERM: 'xterm-256color',
            },
          }
        );
        let output = '';
        child.onData((chunk) => {
          output += chunk;
        });
        let exited: number | undefined;
        child.onExit((event) => {
          exited = event.exitCode;
        });
        try {
          await vi.waitFor(() => expect(output).toMatch(/[#$] /), { timeout: 7000 });
          expect(agent.status().sessionCount).toBe(target.length ? 1 : 0);
          child.write('stty size\r');
          await vi.waitFor(() => expect(output).toContain('32 90'));
          child.resize(107, 37);
          child.write('sleep 20\r');
          await vi.waitFor(() => expect(output).toContain('sleep 20'));
          child.write('\x03');
          await vi.waitFor(() => expect(output.split(/[#$] /).length).toBeGreaterThanOrEqual(4));
          child.write('stty size; test -z "$MONGO_URI" && exit 17\r');
          await vi.waitFor(() => expect(output).toContain('37 107'), { timeout: 3000 });
          await vi.waitFor(() => expect(exited).toBe(17), { timeout: 3000 });
          expect(agent.status().sessionCount).toBe(0);
        } finally {
          if (exited === undefined) child.kill();
        }
      }
      const unused = (await (await issue(token, {})).json()).data;
      await changeManagedCliToken({
        action: 'revoke',
        id: metadata.id,
        revision: metadata.revision,
      });
      expect(await redeemTerminalTicket(unused)).toBeNull();
    } finally {
      await io?.close();
      await agent?.stop();
      await mongoose.disconnect();
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
      await run('docker', ['rm', '-f', mongo]);
    }
  },
  45000
);
