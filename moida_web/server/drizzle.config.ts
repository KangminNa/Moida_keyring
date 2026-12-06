import { defineConfig } from 'drizzle-kit';

// drizzle-kit은 .env를 스스로 읽지 않으므로 여기서 읽는다
try {
  process.loadEnvFile('.env');
} catch {
  // .env 없음
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://moida:moida@localhost:5433/moida' },
  verbose: true,
  strict: true,
});
