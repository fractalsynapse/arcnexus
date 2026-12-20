import { readSecret } from '../../foundation/src/secret-file.js';
import { Client } from 'pg';

/** Load a dedicated application's credential from its mounted Docker secret. */
export async function connectDatabase(applicationName?: string) {
  const connectionString = process.env.ARC_DATABASE_URL;
  const file = process.env.ARC_DB_PASSWORD_FILE;
  if (!connectionString && !file) throw new Error('Configure a database connection');
  const password = file ? readSecret(file) : undefined;
  const database = new Client({ connectionString, password, application_name: applicationName });
  await database.connect();
  return database;
}

/** Give command traffic, replay and PostgreSQL LISTEN independent sockets. */
export type LiveDatabases = {
  control: Client;
  replay: Client;
  notifications: Client;
};

export { readSecret };
