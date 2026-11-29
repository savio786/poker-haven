// Writes the Worker's secrets to a JSON file for `wrangler deploy --secrets-file`.
// Only secrets that are set in GitHub are written; anything left empty is skipped,
// so a value already stored on Cloudflare is never wiped. Run in CI only.
import { writeFileSync } from 'node:fs';

const NAMES = ['JWT_SECRET', 'ADMIN_EMAILS', 'RESEND_API_KEY', 'EMAIL_FROM', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
const out = process.argv[2];
if (!out) throw new Error('usage: node scripts/secrets-file.mjs <output.json>');

const secrets = {};
for (const name of NAMES) {
  const v = (process.env[name] ?? '').trim();
  if (v) secrets[name] = v;
}
if (secrets.JWT_SECRET && secrets.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET must be at least 32 characters. Make one with: openssl rand -base64 48');
  process.exit(1);
}
writeFileSync(out, JSON.stringify(secrets), { mode: 0o600 });
console.log(`Secrets to upload: ${Object.keys(secrets).join(', ') || '(none — keeping what Cloudflare already has)'}`);
