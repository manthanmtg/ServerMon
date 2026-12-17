import { z } from 'zod';

// The host chooses the instance ID and all descendants. Only a parent may be supplied.
export const dataRootMessage =
  'Choose an absolute data directory such as /data, without traversal, system directories or symlinks.';
export const dataRootSchema = z
  .string()
  .max(4000)
  .regex(/^\/[a-zA-Z0-9_./ -]+$/, dataRootMessage)
  .transform((root) => root.replace(/\/+$/, ''))
  .refine(
    (root) =>
      root.length > 1 &&
      !/^\/(?:bin|boot|dev|etc|lib64?|proc|run|sbin|sys|usr|var\/lib\/(?:docker|containerd))(?:\/|$)/.test(
        root
      ) &&
      root
        .slice(1)
        .split('/')
        .every(
          (part) =>
            part.length > 0 &&
            part === part.trim() &&
            part !== '.' &&
            part !== '..' &&
            !/^[a-f\d]{24}$/i.test(part)
        ),
    dataRootMessage
  );
