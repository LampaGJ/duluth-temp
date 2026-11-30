/** Types for scripts/lib/update/hosts.mjs: the hosts table, before the registry parses it. */
import type { Host } from './schema.mjs';

export const HOSTS: Readonly<Record<string, Host>>;
