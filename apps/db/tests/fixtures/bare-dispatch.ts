import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Context } from 'cordis';
import type { TestContext } from 'node:test';
import {
  packWorkCheckpoint,
  stagingPublisherPath,
  workCheckpointPath,
  type GitWorkDispatch,
  type GitPublicationDraft,
  type GitStagingDispatch,
} from '../../../../packages/collaboration/src/index.js';
import type { Journal } from '../../../../packages/coordination/src/index.js';
import { serveApi } from '../../../api/src/index.js';
import { hostedStagingPublisher } from '../../../host/src/staging-publisher.js';
import { gitStagingPublisherPlugin } from '../../../api/src/git-staging-publisher.js';
import type { connect } from './hosted-coordination.js';

/** Model a repository-bound Git publisher with a real isolated server and journal. */
export class BareDispatch {
  readonly context = new Context();
  readonly signal = new AbortController().signal;
  readonly remote: string;
  private base!: string;
  private head!: string;
  private tree!: string;
  private key = randomUUID();
  private gateway!: string;

  /** Own disposable source and target repositories under the test directory. */
  private constructor(
    private readonly root: string,
    private readonly upstream: string,
  ) {
    this.remote = pathToFileURL(upstream).href;
  }

  /** Mount the real API handler against the fixture's exact Git object store. */
  static async create(
    t: TestContext,
    directory: string,
    database: Awaited<ReturnType<typeof connect>>,
  ) {
    const bare = new BareDispatch(directory, join(directory, 'remote.git'));
    bare.seed();
    const workerTokenFile = join(directory, 'worker');
    const config = join(directory, 'bare.json');
    writeFileSync(workerTokenFile, bare.key, { mode: 0o600 });
    const binding = { kind: 'bare' as const, directory: bare.upstream, remote: bare.remote };
    writeFileSync(config, JSON.stringify({ ...binding, workerTokenFile, target: 'staging' }));
    const platform = {
      get database(): typeof database {
        throw new Error('Panel connection unavailable during checkpoint delivery');
      },
      control: database,
    };
    await bare.context.use(gitStagingPublisherPlugin(config, platform));
    const gateway = await serveApi((request) => {
      const path = new URL(request.url).pathname;
      if (path === stagingPublisherPath) return bare.context.gitStagingPublisherApi!(request);
      if (path === workCheckpointPath) return bare.context.gitWorkPublisherApi!(request);
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    bare.gateway = gateway.url;
    t.after(() => new Promise<void>((resolve) => gateway.server.close(() => resolve())));
    return bare;
  }

  /** Seed independent refs and the reviewed contributor commit without calling a forge. */
  private seed() {
    this.git('init', '--bare', this.upstream);
    this.git('init', '--initial-branch=staging');
    this.git('remote', 'add', 'origin', this.remote);
    this.git('commit', '--allow-empty', '-m', 'Base');
    this.base = this.git('rev-parse', 'HEAD');
    this.git('push', 'origin', 'HEAD:refs/heads/staging', 'HEAD:refs/heads/main');
    writeFileSync(join(this.root, 'message.txt'), 'Reviewed contributor work.');
    this.git('add', 'message.txt');
    this.git('commit', '-m', 'Reviewed source');
    this.head = this.git('rev-parse', 'HEAD');
    this.tree = this.git('rev-parse', 'HEAD^{tree}');
    this.git('push', 'origin', 'HEAD:refs/heads/contributor');
  }

  /** Observe provenance and require a single exact authorized write. */
  async verify({
    journal,
    receipt,
    worker,
  }: {
    journal: Journal;
    receipt: string;
    worker: string;
  }) {
    await this.checkpoint(journal, receipt, worker);
    const draft: GitPublicationDraft = {
      remote: this.remote,
      target: 'staging',
      expectedTarget: this.base,
      reviewedSource: this.head,
      tree: this.tree,
      message:
        'fix: publish reviewed contributor message\n\nPurpose\nRetain the reviewed message.txt change.',
      contributor: { remote: this.remote, branch: 'contributor' },
    };
    const landing = await this.context.gitRepository.prepare(this.root, draft, this.signal);
    const args = { receipt, worker, run: journal.run, publication: { ...draft, landing } };
    this.accept(journal, args.publication);
    await this.apply(journal, args);
    assert.equal(
      this.git('--git-dir=' + this.upstream, 'show', '-s', '--format=%B', landing),
      draft.message,
    );
    assert.equal(await this.remoteHead('main'), this.base);
  }

  /** Transfer a checked object using the real API instead of writing the server's work ref. */
  private async checkpoint(journal: Journal, receipt: string, worker: string) {
    const branch = String(journal.run) + '-task';
    this.git('commit', '--allow-empty', '-m', 'Hosted work checkpoint');
    const head = this.git('rev-parse', 'HEAD');
    const checkpoint = { remote: this.remote, branch, head };
    const pack = await packWorkCheckpoint(this.root, checkpoint, this.signal);
    const send = (input: GitWorkDispatch) => this.call(workCheckpointPath, input);
    const dispatch = { checkpoint, pack, worker, receipt, run: journal.run };
    assert.equal((await send(dispatch)).status, 409);
    journal.record({ branch, workspace: journal.run, checkpoint: { head } });
    journal.record({ gitWorkCheckpoint: checkpoint });
    assert.equal(
      (await send({ ...dispatch, checkpoint: { ...checkpoint, head: this.base } })).status,
      409,
    );
    const result = await send(dispatch);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { retained: head });
    assert.equal(await this.remoteHead(branch), head);
    assert.equal(await this.remoteHead('staging'), this.base);
  }

  /** Read one exact branch from the same trusted fixture binding. */
  private remoteHead(branch: string) {
    return this.context.gitRepository.remoteHead(this.root, branch, this.signal);
  }

  /** Bind the verified source and staging base to the actual pending receipt. */
  private accept(journal: Journal, publication: GitStagingDispatch['publication']) {
    const verification = {
      tree: this.tree,
      base: this.base,
      capture: 'model',
      acceptance: 'criteria',
      inputs: 'checks',
    };
    journal.record({
      publication: {
        head: this.head,
        parent: this.base,
        candidate: this.tree,
        target: publication.target,
        verification,
      },
    });
    journal.record({ gitPublication: publication });
    journal.record({
      candidate: { digest: this.tree },
      verdict: { candidate: this.tree, kind: 'accepted', verification },
    });
  }

  /** Send one exact update and retain the fence until Git confirms the effect. */
  private async apply(journal: Journal, args: GitStagingDispatch) {
    const { landing } = args.publication;
    await journal.withStagingIntegration(async (lease) => {
      await lease.begin();
      const unauthenticated = await this.call(stagingPublisherPath, args, 'invalid');
      assert.equal(unauthenticated.status, 401);
      const malformed = await this.call(stagingPublisherPath, { ...args, run: 'invalid' });
      assert.deepEqual(await malformed.json(), {
        kind: 'refused',
        reason: 'Invalid protected Git dispatch envelope',
      });
      const host = this.host(args);
      const { publication, run, review } = args;
      const reply = await host.stage({ publication, run, review }, this.signal);
      assert.deepEqual(reply, { kind: 'published', commit: landing });
      const replay = await host.stage({ publication, run, review }, this.signal);
      assert.equal(replay.kind, 'uncertain');
      assert.match(replay.reason, /already claimed/);
      assert(
        await this.context.gitRepository.observesLanding(this.root, args.publication, this.signal),
      );
      await lease.resolved();
    });
  }

  /** Connect with the same receipt-bound client and token-file mechanism as the Host. */
  private host({ receipt, worker }: GitStagingDispatch) {
    const url = 'ARC_HOST_STAGING_PUBLISHER_URL';
    const token = 'ARC_HOST_STAGING_PUBLISHER_TOKEN_FILE';
    const previous = [process.env[url], process.env[token]];
    process.env[url] = this.gateway + stagingPublisherPath;
    process.env[token] = join(this.root, 'worker');
    try {
      const publisher = hostedStagingPublisher(receipt, worker);
      assert(publisher);
      return publisher;
    } finally {
      for (const [index, key] of [url, token].entries()) {
        const value = previous[index];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  /** Send an isolated request to the real private HTTP route. */
  private call(path: string, body: object, key: string = this.key) {
    return fetch(this.gateway + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    });
  }

  /** Run local-only Git with deterministic fixture identity. */
  private git(...args: string[]) {
    return execFileSync(
      '/usr/bin/git',
      ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
      {
        cwd: this.root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ).trim();
  }
}
