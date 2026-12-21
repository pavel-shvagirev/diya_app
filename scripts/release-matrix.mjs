import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const targets = {
  'linux-x64': { os: 'ubuntu-26.04', arch: 'x64', script: 'dist:linux' },
  'linux-arm64': { os: 'ubuntu-26.04-arm', arch: 'arm64', script: 'dist:linux' },
  'macos-arm64': { os: 'macos-latest', arch: 'arm64', script: 'dist:mac' },
  'windows-x64': { os: 'windows-latest', arch: 'x64', script: 'dist:win' },
  'windows-arm64': { os: 'windows-11-arm', arch: 'arm64', script: 'dist:win' },
};

export function releaseMatrix(event, ref, target = 'all') {
  if (event === 'workflow_dispatch') {
    if (!ref.startsWith('refs/heads/')) throw new Error('Choose a branch for a dry run');
    if (target !== 'all') {
      if (!Object.hasOwn(targets, target)) throw new Error('Unknown build target');
      return { include: [targets[target]] };
    }
  }
  return { include: Object.values(targets) };
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { GITHUB_EVENT_NAME, GITHUB_REF, TARGET } = process.env;
  console.log(`matrix=${JSON.stringify(releaseMatrix(GITHUB_EVENT_NAME, GITHUB_REF, TARGET))}`);
}
