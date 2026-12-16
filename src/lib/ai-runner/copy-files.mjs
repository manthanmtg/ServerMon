// This child runs as the profile user, including all source reads. No shell or Git checkout.
import { cp, lstat, readlink, realpath, statfs } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [source, destination, artifacts] = process.argv.slice(2);
const inside = (base, file) => file === base || file.startsWith(base + path.sep);

async function copyWorkspace() {
  const target = await realpath(destination);
  if (
    source === path.parse(source).root ||
    inside(source, target) ||
    inside(artifacts, source) ||
    !(await lstat(source)).isDirectory()
  ) {
    throw new Error('Choose a workspace directory outside the copy and run artifacts');
  }
  const hasGit = await lstat(path.join(source, '.git')).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  for (
    let parent = path.dirname(source);
    !hasGit && parent !== path.dirname(parent);
    parent = path.dirname(parent)
  ) {
    const metadata = await lstat(path.join(parent, '.git')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (metadata) throw new Error('Use the Git repository root for Temporary Copy');
  }
  const space = await statfs(destination);
  let remaining = space.bavail * space.bsize;
  const seenLinks = [];
  await cp(source, destination, {
    recursive: true,
    dereference: false,
    verbatimSymlinks: true,
    preserveTimestamps: true,
    async filter(file) {
      const name = path.relative(source, file);
      if (file === artifacts || name === '.worktrees/ai-runner' || name === '.git/worktrees')
        return false;
      const info = await lstat(file);
      if (
        (path.basename(file) === '.git' && !info.isDirectory()) ||
        /(^|\/)\.git\/(objects\/info\/alternates|commondir)$/.test(name)
      ) {
        throw new Error('Temporary Copy requires self-contained Git history: ' + name);
      }
      if (info.isSymbolicLink()) {
        const link = await readlink(file);
        if (
          path.isAbsolute(link) ||
          !inside(source, path.resolve(path.dirname(file), link)) ||
          !inside(source, await realpath(file))
        ) {
          throw new Error('Unsafe workspace symlink: ' + name);
        }
        seenLinks.push(name);
      } else if (info.isFile()) {
        remaining -= info.size;
        if (remaining < 0) throw new Error('Insufficient space in /tmp for Temporary Copy');
      } else if (!info.isDirectory()) throw new Error('Unsupported workspace entry: ' + name);
      return true;
    },
  });
  // Recheck the resulting tree after exclusions, before allowing execution.
  for (const name of seenLinks) {
    if (!inside(target, await realpath(path.join(target, name))))
      throw new Error('Unsafe copied link: ' + name);
  }
  if (
    await lstat(path.join(target, '.git/config')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    })
  ) {
    const keys = execFileSync(
      'git',
      ['config', '--file', path.join(target, '.git/config'), '--name-only', '--list'],
      { encoding: 'utf8' }
    );
    if (/^core\.worktree$/im.test(keys))
      throw new Error('Temporary Copy cannot use a configured Git worktree path');
  }
}
copyWorkspace().catch((error) => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
