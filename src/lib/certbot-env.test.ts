import { describe, expect, it } from 'vitest';
import {
  SYSTEM_PYTHON_DIST_PACKAGES,
  buildCertbotShellPrefix,
  buildCertbotSystemPythonEnv,
  isCertbotPythonConflict,
} from './certbot-env';

describe('certbot-env', () => {
  it('detects pyOpenSSL/cryptography AttributeError and OpenSSL crypto.py failures', () => {
    expect(
      isCertbotPythonConflict(
        `File "/usr/lib/python3/dist-packages/OpenSSL/crypto.py", line 846, in X509Extension
  _lib.GEN_EMAIL: "email",
AttributeError: module 'lib' has no attribute 'GEN_EMAIL'`
      )
    ).toBe(true);

    expect(
      isCertbotPythonConflict(
        'Traceback:\n  File "/usr/lib/python3/dist-packages/OpenSSL/__init__.py"\nImportError: cannot import name SSL'
      )
    ).toBe(true);

    expect(isCertbotPythonConflict('Challenge failed for domain example.com')).toBe(false);
    expect(isCertbotPythonConflict('Another instance of certbot is already running.')).toBe(false);
  });

  it('prepends system dist-packages to PYTHONPATH when available', () => {
    const env = buildCertbotSystemPythonEnv(
      { PATH: '/usr/bin', PYTHONPATH: '/custom/site' },
      { existsImpl: (dir) => dir === SYSTEM_PYTHON_DIST_PACKAGES }
    );
    expect(env).toEqual({
      PATH: '/usr/bin',
      PYTHONPATH: `${SYSTEM_PYTHON_DIST_PACKAGES}:/custom/site`,
    });
  });

  it('returns undefined when system dist-packages is missing or already first', () => {
    expect(buildCertbotSystemPythonEnv({}, { existsImpl: () => false })).toBeUndefined();

    expect(
      buildCertbotSystemPythonEnv(
        { PYTHONPATH: `${SYSTEM_PYTHON_DIST_PACKAGES}:/other` },
        { existsImpl: () => true }
      )
    ).toBeUndefined();
  });

  it('builds shell PYTHONPATH prefix when system dist-packages exists', () => {
    expect(buildCertbotShellPrefix({ existsImpl: () => true })).toBe(
      `PYTHONPATH=${SYSTEM_PYTHON_DIST_PACKAGES}\${PYTHONPATH:+:$PYTHONPATH}`
    );
    expect(buildCertbotShellPrefix({ existsImpl: () => false })).toBeUndefined();
  });
});
