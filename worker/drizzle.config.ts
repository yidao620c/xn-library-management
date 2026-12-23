import { defineConfig } from 'drizzle-kit';

// 仅用于 `drizzle-kit generate` 生成 SQL 迁移；实际执行用 `wrangler d1 migrations apply`
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './migrations',
});
