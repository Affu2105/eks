import { app } from './app.js';
import { config } from './config/env.js';
import { pool } from './db/database.js';

if (!config.database.host && !process.env.PGHOST) {
  console.warn('No database host configured. PostgreSQL will use localhost. For RDS, set DB_HOST in the project root .env and restart the API. The .env.example file is only a template.');
}

const server = app.listen(config.port, () => console.log(`Employee API listening on port ${config.port}`));

const shutdown = async (signal) => {
  console.log(`${signal} received, shutting down`);
  server.close(async () => { await pool.end(); process.exit(0); });
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
