import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { AppServerConnection } from '../../../packages/execution/src/app-server.js';
import { regularPath } from './host-workspace.js';
import { providerDispatch } from './provider-dispatch.js';

const accountSchema = z.object({ account: z.object({ type: z.string() }).nullable() });
const secureUrl = z.url().refine((url) => new URL(url).protocol === 'https:');
const loginSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chatgpt'), loginId: z.string(), authUrl: secureUrl }),
  z.object({
    type: z.literal('chatgptDeviceCode'),
    loginId: z.string(),
    verificationUrl: secureUrl,
    userCode: z.string(),
  }),
]);
type LoginMethod = z.output<typeof loginSchema>['type'];
const loginCompletion = z.object({
  loginId: z.string(),
  success: z.boolean(),
  error: z.string().nullish(),
});

/** A launcher-owned Codex process with one isolated managed login for all accepted environments. */
export async function withCodexAccount<T>(
  executable: string,
  home: string,
  effect: (account: CodexAccount) => Promise<T>,
) {
  verifyAccountPath(executable, home);
  return providerDispatch(join(home, '.account.lock'))(async () => {
    const process = spawn(
      executable,
      ['app-server', '--stdio', '--enable', 'per_environment_context'],
      {
        cwd: home,
        env: { PATH: '/usr/bin:/bin', CODEX_HOME: home, LANG: 'C.UTF-8' },
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    const connection = new AppServerConnection(process.stdout, process.stdin);
    const closed = once(process, 'close');
    void closed.catch((error: Error) => connection.close(error));
    try {
      await connection.initialize();
      return await effect(new CodexAccount(connection));
    } finally {
      connection.close();
      process.stdin.end();
      process.kill();
      await closed;
    }
  });
}

/** Protect the dedicated account directory without touching a user's existing Codex login. */
function verifyAccountPath(executable: string, home: string) {
  if (!isAbsolute(executable) || !isAbsolute(home))
    throw new Error('Use absolute paths for the approved Codex executable and account directory');
  accessSync(executable, constants.X_OK);
  const personal = resolve(process.env.CODEX_HOME ?? join(homedir(), '.codex'));
  if (home === personal || home.startsWith(personal + '/'))
    throw new Error('Use a dedicated launcher account directory outside the personal Codex home');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const stat = regularPath(home, true);
  if (stat.mode & 0o077 || stat.uid !== process.getuid?.())
    throw new Error('App Server account storage must be private and owned by the launcher user');
}

/** Manage sign-in and refresh exclusively inside the trusted App Server process. */
export class CodexAccount {
  /** Keep protocol access and server lifetime under the launcher account owner. */
  constructor(readonly connection: AppServerConnection) {}

  /** Refresh stays entirely within the managed App Server. Return the login mode only. */
  async mode(refreshToken = false) {
    const result = accountSchema.parse(
      await this.connection.request('account/read', { refreshToken }),
    );
    return result.account?.type ?? null;
  }

  /** Authorize a fresh managed account without reading or exporting any token. */
  async signIn(
    showUrl: (url: string, userCode?: string) => void,
    method: LoginMethod = 'chatgptDeviceCode',
  ) {
    if ((await this.mode()) === 'chatgpt') return;
    const result = await new ManagedSignIn(this.connection).begin(method, showUrl);
    if (!result.success) throw new Error(result.error ?? 'Codex App Server sign-in failed');
    if ((await this.mode()) !== 'chatgpt')
      throw new Error('Codex App Server did not establish managed ChatGPT sign-in');
  }
}

type LoginResult = z.output<typeof loginCompletion>;

/** Retain a completion that arrives in the same protocol frame batch as its login ID. */
class ManagedSignIn {
  private readonly early = new Map<string, LoginResult>();
  private login?: string;
  private complete!: (result: LoginResult) => void;
  private fail!: (error: unknown) => void;
  private readonly finished = new Promise<LoginResult>((resolve, reject) => {
    this.complete = resolve;
    this.fail = reject;
  });

  /** Attach completion handling before asking App Server to start the managed login. */
  constructor(private readonly connection: AppServerConnection) {
    void this.finished.catch(() => {});
  }

  /** On protocol failure, stop waiting without touching another launcher account. */
  async begin(method: LoginMethod, showUrl: (url: string, code?: string) => void) {
    const { signal } = this.connection;
    signal.throwIfAborted();
    const disconnect = () => this.fail(signal.reason);
    signal.addEventListener('abort', disconnect, { once: true });
    const unsubscribe = this.connection.observeSystem((name, params) => this.observe(name, params));
    try {
      const login = loginSchema.parse(
        await this.connection.request('account/login/start', { type: method }),
      );
      this.login = login.loginId;
      const observed = this.early.get(this.login);
      if (observed) return observed;
      if (login.type === 'chatgptDeviceCode') showUrl(login.verificationUrl, login.userCode);
      else showUrl(login.authUrl);
      return await this.finished;
    } finally {
      unsubscribe();
      signal.removeEventListener('abort', disconnect);
    }
  }

  /** A notification may precede the asynchronous continuation that knows its login ID. */
  private observe(name: string, params: unknown) {
    if (name !== 'account/login/completed') return;
    const result = loginCompletion.safeParse(params);
    if (!result.success) return;
    if (!this.login) this.early.set(result.data.loginId, result.data);
    else if (result.data.loginId === this.login) this.complete(result.data);
  }
}
