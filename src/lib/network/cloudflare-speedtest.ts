// Use the public measurement endpoints from https://github.com/cloudflare/speedtest.
// Keep this server-side fallback bounded, including when scheduled every 30 minutes.
const origin = 'https://speed.cloudflare.com';

async function sample(direction: 'down' | 'up', bytes: number, signal: AbortSignal) {
  const upload = direction === 'up';
  const body = upload ? new Uint8Array(bytes) : undefined;
  const url = upload ? origin + '/__up' : origin + '/__down?bytes=' + bytes;
  const start = performance.now();
  const response = await fetch(url, {
    method: upload ? 'POST' : 'GET',
    body,
    cache: 'no-store',
    redirect: 'error',
    signal,
    headers: { 'Accept-Encoding': 'identity' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Cloudflare speed test returned HTTP ${response.status}.`);
  }
  const received = await response.arrayBuffer();
  if (!upload && received.byteLength !== bytes)
    throw new Error('Cloudflare returned an incomplete speed test sample.');
  return Math.max(performance.now() - start, 1);
}

async function throughput(direction: 'down' | 'up', signal: AbortSignal) {
  let total = 0;
  let mbps = 0;
  // Increase the payload on fast connections. Include request overhead so the
  // estimate reflects end-to-end HTTP throughput, even on high latency links.
  for (const bytes of [100_000, 1_000_000, 10_000_000]) {
    const elapsed = await sample(direction, bytes, signal);
    total += bytes;
    mbps = (bytes * 8) / elapsed / 1000;
    if (elapsed >= 1000) break;
  }
  return { total, mbps: Number(mbps.toFixed(2)) };
}

export async function runCloudflareSpeedtest() {
  const signal = AbortSignal.timeout(90_000);
  try {
    await sample('down', 0, signal); // Exclude initial connection setup from latency.
    const times: number[] = [];
    for (let i = 0; i < 3; i++) times.push(await sample('down', 0, signal));
    const pingMs = Number(times.sort((a, b) => a - b)[1].toFixed(2));
    const download = await throughput('down', signal);
    const upload = await throughput('up', signal);
    return {
      serverName: 'Cloudflare',
      pingMs,
      downloadMbps: download.mbps,
      uploadMbps: upload.mbps,
      bytesReceived: download.total,
      bytesSent: upload.total,
    };
  } catch (error) {
    if (signal.aborted) throw new Error('Cloudflare speed test timed out after 90 seconds.');
    if (error instanceof TypeError)
      throw new Error(
        'Could not reach speed.cloudflare.com. Check outbound HTTPS and DNS on the server.'
      );
    throw error;
  }
}
