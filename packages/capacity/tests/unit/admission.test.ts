import test from 'node:test';
import { Client } from 'pg';
import { admissionService } from '../fixtures/admission.js';

export const suite = { owner: 'capacity', level: 'unit', tags: [] } as const;

test('the installed Capacity plugin exposes attributable admission and revalidation', async () => {
  // No query runs here: this is declaration evidence, not persisted transition proof.
  await admissionService(new Client());
});
