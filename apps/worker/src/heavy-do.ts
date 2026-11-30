import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { runDetection } from './fairness.js';
import { nextQuarterHour } from './clock-time.js';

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

  /* ---------- the scheduler clock (only on the 'clock' copy) ---------- */

  /** Starts the 15-minute clock if it isn't running. Cheap to call often. */
  async ensureClock(): Promise<number> {
    const at = await this.ctx.storage.getAlarm();
    if (at) return at;
    const first = Date.now() + 5_000;
    await this.ctx.storage.setAlarm(first);
    return first;
  }

  /** Runs the scheduler, then books the next run on the next quarter hour. */
  override async alarm(): Promise<void> {
    const now = Date.now();
    try {
      const { runScheduled } = await import('./index.js');
      await runScheduled(this.env, 'clock', now);
    } finally {
      // Always book the next run, even if this one failed, so the clock never stops.
      await this.ctx.storage.setAlarm(nextQuarterHour(now));
    }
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

/**
 * The scheduler's clock. Cloudflare's free plan allows only 5 cron triggers per account, and
 * other Workers on this account already use them, so a Durable Object alarm runs the
 * scheduler instead: it fires every 15 minutes and books the next run itself.
 */
export function clock(env: Env) {
  return env.HEAVY.get(env.HEAVY.idFromName('clock'));
}
