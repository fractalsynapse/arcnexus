import assert from 'node:assert/strict';
import { Context } from 'cordis';
import { Client } from 'pg';
import { capacityPlugin, type Capacity } from '../../src/index.js';

export interface Admission {
  operator: string;
  provider: string;
}

export interface AdmissionService extends Capacity {
  resolveAdmission(operator: string, provider: string): Promise<Admission | undefined>;
  validateAdmission(admission: Admission): Promise<boolean>;
}

/** Install the real plugin and assert the consumer-facing declaration boundary. */
export async function admissionService(database: Client): Promise<AdmissionService> {
  const context = new Context();
  await context.use(capacityPlugin(database));
  const service = context.capacity;
  assert.equal(
    typeof Reflect.get(service, 'resolveAdmission'),
    'function',
    'Capacity must expose attributable provider admission resolution',
  );
  assert.equal(
    typeof Reflect.get(service, 'validateAdmission'),
    'function',
    'Capacity must revalidate retained admission against durable state',
  );
  return service as AdmissionService;
}
