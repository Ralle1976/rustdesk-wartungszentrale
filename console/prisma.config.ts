import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

// Address of the role that owns the tables: migrations run as wartung_owner, never as the application. Only the
// migrate command is given this variable, in its environment. That separation holds for the containers: the
// application gets APP_DATABASE_URL alone (stage 2B: the application container never receives it). In a local
// checkout it does not: there Next.js loads the .env file with MIGRATION_DATABASE_URL into the application
// process. So the migration address stays out of the .env file there and is given only to the migrate command.
// prisma generate loads this file as well and needs no database: the address is read only when it is set. Without
// the variable prisma migrate deploy stops with Prisma's ConfigValidationError, which asks for datasource.url.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: process.env.MIGRATION_DATABASE_URL ? { url: env('MIGRATION_DATABASE_URL') } : {},
});
