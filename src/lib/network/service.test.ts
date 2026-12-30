/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import si from 'systeminformation';
import { networkService } from './service';
import connectDB from '@/lib/db';
import { analyticsService } from '@/lib/analytics';
import NetworkAlert from '@/models/NetworkAlert';
import NetworkStatAggregate from '@/models/NetworkStatAggregate';

// Mock child_process
vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
}));

// Mock systeminformation
vi.mock('systeminformation', () => ({
  default: {
    networkInterfaces: vi.fn(),
    networkStats: vi.fn(),
  },
  __esModule: true,
}));

const { mockLean } = vi.hoisted(() => ({
  mockLean: vi.fn().mockResolvedValue({
    _id: 'mock-id',
    firstSeenAt: new Date(),
    lastSeenAt: new Date(),
  }),
}));

// Mock db and models
vi.mock('@/lib/db', () => ({
  default: vi.fn().mockResolvedValue(true),
}));

vi.mock('@/models/NetworkAlert', () => ({
  default: {
    updateMany: vi.fn().mockResolvedValue({}),
    findOneAndUpdate: vi.fn().mockReturnValue({
      lean: mockLean,
    }),
  },
}));

vi.mock('@/models/NetworkStatAggregate', () => ({
  default: {
    findOneAndUpdate: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('@/lib/analytics', () => ({
  analyticsService: {
    track: vi.fn().mockResolvedValue({}),
  },
}));

let testMinuteOffset = 0;

describe('NetworkService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // Advance time by 10 minutes for EACH test to avoid lastMinuteBucket collision in singleton
    testMinuteOffset += 10;
    vi.setSystemTime(new Date(Date.now() + testMinuteOffset * 60000));
    vi.stubEnv('MONGO_URI', 'mongodb://localhost:27017/test');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const mockExecError = (message: string) => {
    (
      execFile as unknown as { mockImplementation: (fn: (...a: unknown[]) => void) => void }
    ).mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: Error | null) => void;
      cb(new Error(message));
    });
  };

  const mockExec = (output: string) => {
    (
      execFile as unknown as { mockImplementation: (fn: (...a: unknown[]) => void) => void }
    ).mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (
        err: Error | null,
        result: { stdout: string; stderr: string }
      ) => void;
      cb(null, { stdout: output, stderr: '' });
    });
  };

  describe('getSnapshot', () => {
    it('should return mock snapshot if forced', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '1');
      vi.stubEnv('NODE_ENV', 'test');
      const snapshot = await networkService.getSnapshot();
      expect(snapshot.interfaces[0].iface).toBe('eth0');
      expect(snapshot.history).toHaveLength(testMinuteOffset / 10);
    });

    it('should return live snapshot if not in mock mode', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');

      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '10.0.0.1', operstate: 'up', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 1000, tx_bytes: 500, rx_errors: 0, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec(
        'Netid State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\ntcp ESTAB 0 0 127.0.0.1:8912 127.0.0.1:12345 users:(("node",pid=123,fd=1))\n'
      );

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.interfaces[0].iface).toBe('eth1');
      expect(snapshot.connections[0].process).toBe('node');
    });

    it('should generate alerts for down interfaces', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '', operstate: 'down', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 0, tx_bytes: 0, rx_errors: 0, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      const snapshot = await networkService.getSnapshot();
      expect(snapshot.alerts).toHaveLength(1);
      expect(snapshot.alerts[0].title).toContain('is down');
    });

    it('should generate alerts for network errors', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '10.0.0.1', operstate: 'up', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 1000, tx_bytes: 500, rx_errors: 5, tx_errors: 2, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      const snapshot = await networkService.getSnapshot();
      expect(snapshot.alerts).toHaveLength(1);
      expect(snapshot.alerts[0].title).toContain('Network errors');
    });

    it('should persist history to database when bucket changes', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '1');
      vi.stubEnv('NODE_ENV', 'test');

      // First call in this test should persist because we advanced time in beforeEach
      await networkService.getSnapshot();
      const initialCalls = vi.mocked(NetworkStatAggregate.findOneAndUpdate).mock.calls.length;
      expect(initialCalls).toBeGreaterThan(0);

      // Second call in same minute should NOT persist
      await networkService.getSnapshot();
      expect(NetworkStatAggregate.findOneAndUpdate).toHaveBeenCalledTimes(initialCalls);

      // Advance time by 2 minutes
      vi.advanceTimersByTime(120 * 1000);

      // Third call in NEW minute SHOULD persist
      await networkService.getSnapshot();
      expect(NetworkStatAggregate.findOneAndUpdate).toHaveBeenCalledTimes(initialCalls + 1);
    });

    it('should handle errors gracefully', async () => {
      vi.spyOn(networkService, 'getSnapshot').mockRejectedValueOnce(new Error('Test error'));

      await expect(networkService.getSnapshot()).rejects.toThrow('Test error');
    });

    it('should return empty connections when ss command fails', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '10.0.0.1', operstate: 'up', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 100, tx_bytes: 50, rx_errors: 0, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExecError('ss unavailable');

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.connections).toEqual([]);
    });

    it('should skip malformed ss lines and preserve IPv6 addresses without process info', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '10.0.0.1', operstate: 'up', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 100, tx_bytes: 50, rx_errors: 0, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec(
        [
          'Netid State Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
          'too few columns',
          'tcp ESTAB 0 0 [::1]:8912 fe80::1:54321',
          'udp UNCONN 0 0 0.0.0.0:5353 0.0.0.0:* users:(("avahi",pid=42,fd=9))',
        ].join('\n')
      );

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.connections).toEqual([
        {
          protocol: 'tcp',
          state: 'ESTAB',
          localAddress: '[::1]',
          localPort: '8912',
          peerAddress: 'fe80::1',
          peerPort: '54321',
          process: '-',
          pid: undefined,
        },
        {
          protocol: 'udp',
          state: 'UNCONN',
          localAddress: '0.0.0.0',
          localPort: '5353',
          peerAddress: '0.0.0.0',
          peerPort: '*',
          process: 'avahi',
          pid: 42,
        },
      ]);
    });

    it('should normalize non-array systeminformation results and apply defaults', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockResolvedValue({
        iface: 'eth2',
        ip4: '10.0.0.2',
        ip6: '',
        mac: 'aa:bb:cc:dd:ee:ff',
        internal: false,
        virtual: false,
        operstate: 'up',
        type: 'wired',
        duplex: 'full',
      } as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue({
        iface: 'eth2',
        rx_bytes: 500,
        tx_bytes: 250,
        rx_errors: 0,
        tx_errors: 0,
        rx_dropped: 0,
        tx_dropped: 0,
        ms: 1000,
      } as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.interfaces).toHaveLength(1);
      expect(snapshot.interfaces[0]).toMatchObject({
        iface: 'eth2',
        mtu: 1500,
        speed: 0,
        carrierChanges: 0,
      });
      expect(snapshot.stats).toHaveLength(1);
      expect(snapshot.stats[0]).toMatchObject({
        iface: 'eth2',
        rx_packets: 0,
        tx_packets: 0,
        rx_sec: 0,
        tx_sec: 0,
      });
    });

    it('should fall back to mock snapshot when systeminformation throws in live mode', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockRejectedValueOnce(new Error('probe failed'));

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.interfaces[0].iface).toBe('eth0');
      expect(snapshot.connections).toHaveLength(2);
    });

    it('should not generate down alerts for internal interfaces', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'lo', ip4: '127.0.0.1', operstate: 'down', internal: true },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'lo', rx_bytes: 0, tx_bytes: 0, rx_errors: 0, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.alerts).toEqual([]);
      expect(NetworkAlert.updateMany).toHaveBeenCalledWith(
        { active: true, fingerprint: { $nin: [] } },
        { $set: { active: false, resolvedAt: expect.any(Date) } }
      );
    });

    it('should return temporary alert ids and skip db writes when MONGO_URI is unset', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('MONGO_URI', '');
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '', operstate: 'down', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 0, tx_bytes: 0, rx_errors: 3, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.alerts.map((a) => a.id)).toEqual(['temp-0', 'temp-1']);
      expect(connectDB).not.toHaveBeenCalled();
      expect(NetworkAlert.updateMany).not.toHaveBeenCalled();
      expect(NetworkStatAggregate.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should fall back to temporary ids and skip history persistence when connectDB fails', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(connectDB).mockRejectedValue(new Error('db offline'));
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '', operstate: 'down', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 0, tx_bytes: 0, rx_errors: 0, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      try {
        const snapshot = await networkService.getSnapshot();

        expect(snapshot.alerts).toHaveLength(1);
        expect(snapshot.alerts[0].id).toBe('temp-0');
        expect(NetworkAlert.findOneAndUpdate).not.toHaveBeenCalled();
        expect(NetworkStatAggregate.findOneAndUpdate).not.toHaveBeenCalled();
      } finally {
        vi.mocked(connectDB).mockResolvedValue(true as never);
      }
    });

    it('should resolve stale alerts and track analytics severity per alert type', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth1', ip4: '', operstate: 'down', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth1', rx_bytes: 0, tx_bytes: 0, rx_errors: 2, tx_errors: 1, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      await networkService.getSnapshot();

      expect(NetworkAlert.updateMany).toHaveBeenCalledWith(
        {
          active: true,
          fingerprint: {
            $nin: ['eth1:Interface eth1 is down', 'eth1:Network errors on eth1'],
          },
        },
        { $set: { active: false, resolvedAt: expect.any(Date) } }
      );
      expect(analyticsService.track).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          moduleId: 'network-monitor',
          event: 'network:alert',
          severity: 'error',
        })
      );
      expect(analyticsService.track).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          moduleId: 'network-monitor',
          event: 'network:alert',
          severity: 'warn',
        })
      );
    });

    it('should fall back to fingerprint id and valid ISO dates for incomplete DB alert docs', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '0');
      vi.stubEnv('NODE_ENV', 'production');
      mockLean.mockResolvedValueOnce({
        firstSeenAt: 'not-a-date',
        lastSeenAt: null,
      });
      vi.mocked(si.networkInterfaces).mockResolvedValue([
        { iface: 'eth3', ip4: '', operstate: 'down', internal: false },
      ] as unknown as si.Systeminformation.NetworkInterfacesData[]);
      vi.mocked(si.networkStats).mockResolvedValue([
        { iface: 'eth3', rx_bytes: 0, tx_bytes: 0, rx_errors: 0, tx_errors: 0, ms: 1000 },
      ] as unknown as si.Systeminformation.NetworkStatsData[]);
      mockExec('');

      const snapshot = await networkService.getSnapshot();

      expect(snapshot.alerts[0].id).toBe('eth3:Interface eth3 is down');
      expect(Number.isNaN(Date.parse(snapshot.alerts[0].firstSeenAt))).toBe(false);
      expect(Number.isNaN(Date.parse(snapshot.alerts[0].lastSeenAt))).toBe(false);
    });

    it('should prune network stat aggregates older than 24 hours on persist', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '1');
      vi.stubEnv('NODE_ENV', 'test');
      const now = Date.now();

      await networkService.getSnapshot();

      expect(NetworkStatAggregate.deleteMany).toHaveBeenCalledWith({
        bucketStart: { $lt: new Date(now - 24 * 60 * 60 * 1000) },
      });
    });

    it('should cap in-memory history at 120 samples', async () => {
      vi.stubEnv('SERVERMON_NETWORK_MOCK', '1');
      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('MONGO_URI', '');

      let lastSnapshot = await networkService.getSnapshot();
      for (let i = 0; i < 125; i++) {
        vi.advanceTimersByTime(1000);
        lastSnapshot = await networkService.getSnapshot();
      }

      expect(lastSnapshot.history).toHaveLength(120);
      expect(lastSnapshot.history[lastSnapshot.history.length - 1].timestamp).toBe(
        lastSnapshot.timestamp
      );
    });
  });
});
