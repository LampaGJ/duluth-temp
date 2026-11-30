/** Types for scripts/lib/page-code.mjs: the page's own address builders and parsers, loaded into a script. */
import type { LivePage } from './live-command.mjs';

export function loadPageCode(root?: string): Promise<{ page: LivePage; close: () => Promise<void> }>;
