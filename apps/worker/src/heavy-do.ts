import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { runDetection } from './fairness.js';

/**
 * CPU-heavy jobs run here instead of in the Worker itself.
 *
 * On Cloudflare's free plan a Worker request gets only 10 ms of CPU, and a strong password
 * hash (PBKDF2, 100,000 rounds) takes about 20 ms, so sign-up and sign-in would fail with
 * error 1102. Durable Objects get 30 s of CPU per request on every plan, so the hash runs
 * at full strength here. The object keeps no state; a few copies share the load.
 */
export class HeavyDO extends DurableObject<Env> {
  hash(password: string): Promise<string> {
    return hashPassword(password);
  }

  verify(password: string, stored: string | null): Promise<boolean> {
    return verifyPassword(password, stored);
  }

  detect(since: number): Promise<{ timing: number; sameIp: number; dumping: number }> {
    return runDetection(this.env, since);
  }
}

const POOL = 8;

/** A random copy for password work, so many sign-ins at once don't queue behind each other. */
export function heavy(env: Env) {
  return env.HEAVY.get(env.HEAVY.idFromName(`pool-${Math.floor(Math.random() * POOL)}`));
}

/** One fixed copy for the fairness scan, so two scans never run side by side. */
export function scanner(env: Env) {
  return env.HEAVY.get(env.HEAVY.idFromName('scanner'));
}
