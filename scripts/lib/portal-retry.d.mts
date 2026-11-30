export declare const TRANSIENT_STATUSES: readonly number[];
export declare const RETRY_WAIT_MS: number;
export declare const MAX_ATTEMPTS: number;
export declare function afterAnswer(status: number, attempt: number): 'ok' | 'retry' | 'stop';
