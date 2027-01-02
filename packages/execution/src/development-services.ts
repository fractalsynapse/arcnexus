import type { Broker, Operation } from '../../service/src/index.js';
import type { ServiceGrants } from '../../service/src/browser.js';
import {
  DevelopmentCompose,
  type ComposeResult,
  type ComposeRunner,
} from './development-compose.js';

export interface DevelopmentServicesOptions {
  worktree: string;
  scope: string;
  spec?: string;
  runner?: ComposeRunner;
  signal?: AbortSignal;
}

function granted(grants: ServiceGrants, service: string) {
  if (!Object.hasOwn(grants, service)) throw new Error('Service unavailable: ' + service);
}

function allow(grants: ServiceGrants, service: string) {
  if (grants[service] === null) throw new Error('Service control unavailable: ' + service);
}

function resultText(result: ComposeResult) {
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

/** Map the service MCP's fixed operations onto the bound Compose project only. */
export class ComposeServiceBroker {
  /** Bind granted service operations to one milestone Compose project. */
  constructor(
    private readonly compose: DevelopmentCompose,
    private readonly grants: ServiceGrants,
    private readonly signal?: AbortSignal,
  ) {}

  /** Execute one already-validated service operation with no project or Docker control. */
  request(operation: Operation): Promise<unknown> {
    this.signal?.throwIfAborted();
    if ('services' in operation) return this.inspect(operation.action, operation.services);
    granted(this.grants, operation.service);
    if (operation.action === 'exec') {
      const allowed = this.grants[operation.service];
      const command = [operation.executable, ...operation.args].join(' ');
      if (!allowed?.includes(command))
        throw new Error('Service diagnostic unavailable: ' + command);
      return this.compose
        .exec(operation.service, operation.executable, operation.args)
        .then(resultText);
    }
    allow(this.grants, operation.service);
    if (operation.action === 'restart')
      return this.compose.restart(operation.service).then(resultText);
    return this.compose.rebuild(operation.service).then(resultText);
  }

  /** Read only the granted Compose services for one inspection operation. */
  private async inspect(
    action: Extract<Operation, { services: string[] }>['action'],
    services: string[],
  ) {
    for (const service of services) granted(this.grants, service);
    let stdout: string;
    if (action === 'ps') stdout = JSON.stringify(await this.compose.status(services));
    else if (action === 'health') stdout = JSON.stringify(await this.compose.health(services));
    else if (action === 'logs')
      stdout = (await Promise.all(services.map((service) => this.compose.logs(service)))).join('');
    else
      stdout = (await Promise.all(services.map((service) => this.compose.endpoint(service)))).join(
        '\n',
      );
    return { status: 0, stdout, stderr: '' };
  }
}

/** One milestone's development Compose project and its scoped service broker. */
export class DevelopmentServices {
  readonly compose: DevelopmentCompose;
  private readonly signal?: AbortSignal;

  /** Create the isolated development project for one durable milestone scope. */
  constructor({ worktree, scope, spec, runner, signal }: DevelopmentServicesOptions) {
    this.compose = new DevelopmentCompose({
      worktree,
      project: DevelopmentCompose.projectName(scope),
      spec,
      runner,
      signal,
    });
    this.signal = signal;
  }

  /** Start the milestone project and wait for all required health checks. */
  async up(services: readonly string[] = []) {
    return this.compose.up(services);
  }

  /** Stop the milestone project and remove only its scoped volumes. */
  async down() {
    return this.compose.down();
  }

  /** Bind one already-granted service broker to this milestone project. */
  broker(grants: ServiceGrants, signal = this.signal): Broker {
    return (operation) => new ComposeServiceBroker(this.compose, grants, signal).request(operation);
  }
}
