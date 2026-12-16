import '@testing-library/jest-dom';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// A worker may be launched by a live ServerMon hub or agent. Drop deployment
// settings before importing application modules. Keep explicit *_TEST_MONGO_URI
// opt-ins for suites that provision disposable databases.
for (const key of Object.keys(process.env)) {
  if (/^(SERVERMON_|FLEET_|AI_RUNNER_|FRP_)/.test(key)) delete process.env[key];
}
delete process.env.MONGO_URI;
delete process.env.JWT_SECRET;
delete process.env.DOMAIN;

// Keep tests offline: gdu auto-install only runs when a test opts in explicitly.
process.env.SERVERMON_GDU_AUTO_INSTALL = 'false';

// Automatically cleanup after each test
afterEach(() => {
  cleanup();
});
