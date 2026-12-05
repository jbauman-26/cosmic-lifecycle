import { CliError } from './errors.js';
import { CLI_COMMAND } from './names.js';
export function emit(format, data, text) {
    console.log(format === 'json' ? JSON.stringify(data, null, 2) : text());
}
export function emitError(format, err) {
    const e = err instanceof CliError ? err : new CliError(err instanceof Error ? err.message : String(err), CLI_COMMAND + ' doctor');
    if (format === 'json')
        console.error(JSON.stringify({ error: e.message, code: e.code, next: e.next }));
    else
        console.error(`Error: ${e.message}\nNext: ${e.next}`);
    process.exitCode = 1;
}
