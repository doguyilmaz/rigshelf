import { execFile } from 'node:child_process';
import type { Store } from '../core/store';
import { startServer, type WorkbenchServer } from '../server';

const DEFAULT_PORT = 47471;
const MAX_PORT_ATTEMPTS = 8;

/** Only the implicit default may move. Never stop or assume ownership of an occupied port. */
export function openWorkbenchServer(
  store: Store,
  requestedPort?: number,
  resetAccess = false,
  publicPort?: number,
  remoteName?: string,
): {
  server: WorkbenchServer;
  moved: boolean;
} {
  const first = requestedPort ?? DEFAULT_PORT;
  const attempts = requestedPort === undefined && !resetAccess ? MAX_PORT_ATTEMPTS : 1;
  for (let offset = 0; offset < attempts; offset++) {
    try {
      return {
        server: startServer(store, first + offset, {
          resetAccess,
          publicPort,
          remoteName,
          backgroundChecks: !process.env.RIGSHELF_NO_BACKGROUND_CHECKS,
        }),
        moved: offset > 0,
      };
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EADDRINUSE')
        throw error;
      if (offset + 1 === attempts)
        throw new Error(
          `Port ${first + offset} is in use. Try rigshelf --port ${Math.min(first + offset + 1, 65535)}. No existing process was stopped.`,
        );
    }
  }
  throw new Error('Could not start the local workbench.');
}

export function browserLauncher(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): string | undefined {
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY || env.CI || env.BROWSER === 'none')
    return;
  if (platform === 'darwin') return '/usr/bin/open';
  if (platform === 'win32') return 'explorer.exe';
  if (platform === 'linux' && (env.DISPLAY || env.WAYLAND_DISPLAY)) return 'xdg-open';
}

/** Only a local interactive launch may open a desktop application. */
export function openLocalBrowser(server: WorkbenchServer): void {
  const launcher = browserLauncher(process.platform, process.env);
  if (!launcher || !process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY) return;
  const fallback = () =>
    process.stderr.write('Could not open the browser. Open the private link above.\n');
  try {
    execFile(
      launcher,
      [server.browserLaunchUrl()],
      { timeout: 10000, windowsHide: true },
      (error) => {
        if (error) fallback();
      },
    ).unref();
  } catch {
    fallback();
  }
}
