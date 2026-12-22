import * as z from 'zod';
import { startServer } from './server';

/** Settings come from the environment: see .env.example. */
const settings = z
  .object({
    DATABASE_URL: z.string().min(1),
    MQTT_URL: z.string().min(1),
    CHIRPSTACK_APPLICATION_ID: z.string().min(1),
    OPERATOR_KEY: z.string().min(6),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().default(3200),
  })
  .safeParse(process.env);

if (!settings.success) {
  console.error(`Settings missing or wrong:\n${z.prettifyError(settings.error)}`);
  process.exit(1);
}

const { DATABASE_URL, MQTT_URL, CHIRPSTACK_APPLICATION_ID, OPERATOR_KEY, HOST, PORT } = settings.data;
startServer({ databaseUrl: DATABASE_URL, mqtt: { url: MQTT_URL, applicationId: CHIRPSTACK_APPLICATION_ID }, operatorKey: OPERATOR_KEY, host: HOST, port: PORT }).then(
  (server) => {
    console.log(`Helios server: ${server.url}`);
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      void server.close().finally(() => process.exit(0));
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  },
  (error) => {
    console.error('Helios server could not start:', error);
    process.exit(1);
  },
);
