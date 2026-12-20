import {
  boundBranchHead,
  type GitHubCredential,
} from '../../../packages/collaboration/src/index.js';
import {
  productionReleasePlugin,
  type ProductionBinding,
} from '../../../packages/release/src/index.js';

/** Supply authorization and publication observations from the maintainer's trusted read side. */
export type HostProductionBinding = Omit<ProductionBinding, 'provider'> & {
  observe: ProductionBinding['provider']['observe'];
  credential?: GitHubCredential;
};

/** Cross-check the maintainer's observation against the protected remote branch using read-only Git. */
export function hostProductionPlugin({ observe, credential, ...binding }: HostProductionBinding) {
  const { directory, remote, target } = binding;
  return productionReleasePlugin({
    ...binding,
    provider: {
      observe,
      async head(signal) {
        signal.throwIfAborted();
        const token = await credential?.(remote);
        signal.throwIfAborted();
        const revision = await boundBranchHead({ directory, remote, token }, target);
        signal.throwIfAborted();
        return revision;
      },
    },
  });
}
