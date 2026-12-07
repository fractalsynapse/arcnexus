type Docker = (args: string[], signal: AbortSignal) => Promise<{ status: number; output: string }>;

/** Signal a Docker allocation refusal before any test process can run. */
export class TestStackNetworkUnavailable extends Error {}

/** Keep private network reservations owned by the same receipt as its Compose services. */
export class TestStackNetworks {
  /** Bind all Docker effects to a provider-owned Compose project name. */
  constructor(
    private readonly project: string,
    private readonly docker: Docker,
  ) {}

  /** Reserve real Docker capacity and let Compose attach services to the reserved networks. */
  async reserve(networks: readonly string[], signal: AbortSignal) {
    const owned = await this.owned(signal);
    const bindings: [string, { external: true; name: string }][] = [];
    for (const key of networks) {
      const name = this.project + '-' + key;
      if (!owned.some((entry) => entry.name === name)) await this.create(name, signal);
      bindings.push([key, { external: true, name }]);
    }
    return Object.fromEntries(bindings);
  }

  /** Remove exact owned networks after Compose has stopped the attached containers. */
  async release(signal: AbortSignal) {
    const owned = await this.owned(signal);
    if (!owned.length) return '';
    return (await this.checked(['network', 'rm', ...owned.map(({ id }) => id)], signal)).trim();
  }

  /** Find earlier reservations for this receipt without sweeping the Docker host. */
  private async owned(signal: AbortSignal) {
    const output = await this.checked(
      [
        'network',
        'ls',
        '--no-trunc',
        '--filter',
        'label=' + this.label,
        '--format',
        '{{.ID}} {{.Name}}',
      ],
      signal,
    );
    return output
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [id, name] = line.trim().split(/\s+/);
        if (!id || !/^[a-f0-9]+$/.test(id) || !name?.startsWith(this.project + '-'))
          throw new TestStackNetworkUnavailable(
            'Docker returned an unexpected test network identity',
          );
        return { id, name };
      });
  }

  /** Require a private bridge with the existing task network policy. */
  private async create(name: string, signal: AbortSignal) {
    await this.checked(
      [
        'network',
        'create',
        '--driver',
        'bridge',
        '--internal',
        '--opt',
        'com.docker.network.bridge.gateway_mode_ipv4=isolated',
        '--label',
        this.label,
        name,
      ],
      signal,
    );
  }

  /** Identify only this receipt’s network reservations on the Docker engine. */
  private get label() {
    return 'io.arcnexus.test-stack=' + this.project;
  }

  /** Preserve Docker's real refusal so an operator can distinguish allocation from health. */
  private async checked(args: string[], signal: AbortSignal) {
    const result = await this.docker(args, signal);
    if (result.status !== 0)
      throw new TestStackNetworkUnavailable(
        'Docker test network unavailable: ' + result.output.trim(),
      );
    return result.output;
  }
}
