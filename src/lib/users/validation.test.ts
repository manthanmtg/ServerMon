import { describe, expect, it } from 'vitest';
import {
  CreateUserBodySchema,
  DeleteUserQuerySchema,
  UpdateUserBodySchema,
  UsersQuerySchema,
} from './validation';

describe('user request validation', () => {
  it('defaults user queries to OS users and accepts web queries', () => {
    expect(UsersQuerySchema.parse({})).toEqual({ type: 'os' });
    expect(UsersQuerySchema.parse({ type: 'web' })).toEqual({ type: 'web' });
    expect(UsersQuerySchema.safeParse({ type: 'other' }).success).toBe(false);
  });

  it('accepts OS names with supported characters and a trailing dollar', () => {
    expect(CreateUserBodySchema.safeParse({ type: 'os', username: '_service-1$' }).success).toBe(
      true
    );
  });

  it('enforces the OS username length boundary', () => {
    expect(CreateUserBodySchema.safeParse({ type: 'os', username: 'a'.repeat(32) }).success).toBe(
      true
    );
    expect(CreateUserBodySchema.safeParse({ type: 'os', username: 'a'.repeat(33) }).success).toBe(
      false
    );
  });

  it('rejects unsafe OS usernames', () => {
    for (const username of ['', '1user', 'User', 'a b', 'a/b', 'a$b']) {
      expect(CreateUserBodySchema.safeParse({ type: 'os', username }).success).toBe(false);
    }
  });

  it('only accepts permitted shells when creating OS users', () => {
    expect(
      CreateUserBodySchema.safeParse({ type: 'os', username: 'alice', shell: '/bin/bash' }).success
    ).toBe(true);
    expect(
      CreateUserBodySchema.safeParse({ type: 'os', username: 'alice', shell: '/tmp/shell' }).success
    ).toBe(false);
  });

  it('accepts each supported login and disabled shell', () => {
    for (const shell of [
      '/bin/bash',
      '/bin/sh',
      '/bin/zsh',
      '/usr/bin/bash',
      '/usr/bin/sh',
      '/usr/bin/zsh',
      '/usr/sbin/nologin',
      '/bin/false',
    ]) {
      expect(CreateUserBodySchema.safeParse({ type: 'os', username: 'alice', shell }).success).toBe(
        true
      );
    }
  });

  it('rejects missing or incorrectly typed create fields', () => {
    for (const input of [
      { username: 'alice' },
      { type: 'web', username: 'alice' },
      { type: 'os' },
      { type: 'os', username: 123 },
      { type: 'os', username: 'alice', shell: null },
    ]) {
      expect(CreateUserBodySchema.safeParse(input).success).toBe(false);
    }
  });

  it('applies the same username validation to OS update and delete requests', () => {
    for (const username of ['Root', '../root', 'a b', 'a$b']) {
      expect(UpdateUserBodySchema.safeParse({ type: 'os', username, sudo: true }).success).toBe(
        false
      );
      expect(DeleteUserQuerySchema.safeParse({ type: 'os', username }).success).toBe(false);
    }
  });

  it('accepts both web roles and rejects a missing role', () => {
    for (const role of ['admin', 'user']) {
      expect(UpdateUserBodySchema.parse({ type: 'web', id: 'alice', role })).toEqual({
        type: 'web',
        id: 'alice',
        role,
      });
    }
    expect(UpdateUserBodySchema.safeParse({ type: 'web', id: 'alice' }).success).toBe(false);
  });

  it('rejects missing discriminators and identifiers in update and delete requests', () => {
    expect(UpdateUserBodySchema.safeParse({ id: 'alice', role: 'user' }).success).toBe(false);
    expect(UpdateUserBodySchema.safeParse({ type: 'web', role: 'user' }).success).toBe(false);
    expect(DeleteUserQuerySchema.safeParse({ id: 'alice' }).success).toBe(false);
    expect(DeleteUserQuerySchema.safeParse({ type: 'os' }).success).toBe(false);
  });

  it('trims web user IDs and accepts only supported roles', () => {
    expect(UpdateUserBodySchema.parse({ type: 'web', id: ' alice ', role: 'admin' })).toEqual({
      type: 'web',
      id: 'alice',
      role: 'admin',
    });
    expect(UpdateUserBodySchema.safeParse({ type: 'web', id: 'alice', role: 'root' }).success).toBe(
      false
    );
    expect(UpdateUserBodySchema.safeParse({ type: 'web', id: '  ', role: 'user' }).success).toBe(
      false
    );
  });

  it('requires an explicit boolean sudo flag for OS updates', () => {
    expect(
      UpdateUserBodySchema.safeParse({ type: 'os', username: 'alice', sudo: false }).success
    ).toBe(true);
    expect(
      UpdateUserBodySchema.safeParse({ type: 'os', username: 'alice', sudo: 'false' }).success
    ).toBe(false);
    expect(UpdateUserBodySchema.safeParse({ type: 'os', username: 'alice' }).success).toBe(false);
  });

  it('validates identifiers for both delete variants', () => {
    expect(DeleteUserQuerySchema.parse({ type: 'web', id: ' alice ' })).toEqual({
      type: 'web',
      id: 'alice',
    });
    expect(DeleteUserQuerySchema.safeParse({ type: 'web', id: ' ' }).success).toBe(false);
    expect(DeleteUserQuerySchema.safeParse({ type: 'os', username: 'alice' }).success).toBe(true);
    expect(DeleteUserQuerySchema.safeParse({ type: 'os', username: '../root' }).success).toBe(
      false
    );
    expect(DeleteUserQuerySchema.safeParse({ type: 'other', id: 'alice' }).success).toBe(false);
  });
});
