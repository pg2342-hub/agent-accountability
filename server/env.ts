// Local development keeps keys (Clerk) in .env.local, the same git-ignored file Vite reads.
// Hosted, the platform sets them and there is no file. Imported first by server/index.ts.
try {
  process.loadEnvFile(new URL("../.env.local", import.meta.url));
} catch {
  /* no file: fine */
}
