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
