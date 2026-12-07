import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from './logger';

const execFileAsync = promisify(execFile);
const logger = createLogger('api:system:reboot');

export async function requestSystemReboot() {
  logger.warn('System reboot requested via API');
  if (process.env.NODE_ENV !== 'production') {
    logger.info('Simulating reboot in development mode');
    return { status: 'simulated' } as const;
  }

  try {
    await execFileAsync('sudo', ['-n', 'reboot'], { timeout: 8000 });
    return { status: 'requested' } as const;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error(`Failed to execute reboot command: ${message}`);
    throw error;
  }
}
