/** An external publication prerequisite that prevents any further staging effect. */
export class PublicationHold extends Error {}

/** Keep the verified receipt resumable while its merge provider is unavailable. */
export class StagingProviderUnavailable extends PublicationHold {}

/** The reviewed parent has neither native nor external staging checks. */
export class MissingStagingPolicy extends StagingProviderUnavailable {}

/** The reviewed bytes need a new assembly and verdict against the observed staging head. */
export class StagingBaseMoved extends Error {
  evidence: readonly string[] = [];

  /** Retain both base identities for the engineering workflow. */
  constructor(
    target: string,
    readonly expected: string,
    readonly observed: string,
  ) {
    super(`The reviewed staging base moved: ${target}`);
  }
}
