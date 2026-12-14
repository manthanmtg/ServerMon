import { z } from 'zod';

export const OS_USERNAME_REGEX = /^[a-z_][a-z0-9_-]{0,31}\$?$/;

export const ALLOWED_OS_SHELLS = [
  '/bin/bash',
  '/bin/sh',
  '/bin/zsh',
  '/usr/bin/bash',
  '/usr/bin/sh',
  '/usr/bin/zsh',
  '/usr/sbin/nologin',
  '/bin/false',
] as const;

export const WEB_USER_ROLES = ['admin', 'user'] as const;

export type WebUserRole = (typeof WEB_USER_ROLES)[number];

export const UsersQuerySchema = z.object({
  type: z.enum(['os', 'web']).default('os'),
});

export const CreateUserBodySchema = z.object({
  type: z.literal('os'),
  username: z.string().regex(OS_USERNAME_REGEX, 'Invalid username format'),
  shell: z.enum(ALLOWED_OS_SHELLS).optional(),
});

export const UpdateUserBodySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('web'),
    id: z.string().trim().min(1, 'User id is required'),
    role: z.enum(WEB_USER_ROLES),
  }),
  z.object({
    type: z.literal('os'),
    username: z.string().regex(OS_USERNAME_REGEX, 'Invalid username format'),
    sudo: z.boolean(),
  }),
]);

export const DeleteUserQuerySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('web'),
    id: z.string().trim().min(1, 'User id is required'),
  }),
  z.object({
    type: z.literal('os'),
    username: z.string().regex(OS_USERNAME_REGEX, 'Invalid username format'),
  }),
]);
