import { clean } from './cloud.js';
import { CLI_COMMAND } from './names.js';
// Only recommend reads in the terminal. Adding a source happens in the signed-in browser.
export function cloudNextSteps(url, storeId, connections) {
    const tutorial = `${url}/tutorial${storeId ? `?workspace=${encodeURIComponent(storeId)}` : ''}`;
    const guide = `Workspace tutorial: ${tutorial}`;
    if (!connections.length)
        return [
            'No sources are connected on Starstead Cloud yet.',
            'Open the tutorial to choose your first source, or run ' + CLI_COMMAND + ' demo for a local walkthrough on an example.',
            guide,
        ];
    const count = `${connections.length} ${connections.length === 1 ? 'connection' : 'connections'} on Starstead Cloud.`;
    const attention = connections.find((c) => c.status === 'failed' || c.status === 'warning' || c.freshness === 'stale');
    if (attention) {
        const name = clean(String(attention.source_name ?? attention.source_id), 80);
        return [count, `${name} needs attention. Inspect recent sync runs: ${CLI_COMMAND} logs --cloud --limit 5`, guide];
    }
    const pending = connections.find((c) => !c.last_success_at || c.status !== 'working');
    if (pending) {
        const name = clean(String(pending.source_name ?? pending.source_id), 80);
        return [count, `Check the sync status for ${name}: ${CLI_COMMAND} sources list --cloud`, guide];
    }
    return [count, 'Browse the metrics available in this workspace: ' + CLI_COMMAND + ' metrics list --cloud', guide];
}
