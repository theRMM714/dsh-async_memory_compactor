export const ROUTER_MODULE = 'dsh-async-memory-compactor/router';
export function supportsAsyncCompaction(document) {
    return document.content.includes(ROUTER_MODULE);
}
export async function loadPresetOptions(remote) {
    const listed = await remote.list();
    if (!listed.ok)
        throw new Error(listed.error.message);
    return Promise.all(listed.value.presets.map(async (row) => {
        let problem = row.broken === undefined ? undefined : 'broken';
        if (problem === undefined) {
            try {
                const document = await remote.read(row.id);
                if (!document.ok || !supportsAsyncCompaction(document.value))
                    problem = 'unsupported';
            }
            catch {
                problem = 'unsupported';
            }
        }
        return {
            id: row.id,
            label: row.name?.trim() || row.id,
            ...(row.description === undefined ? {} : { description: row.description }),
            ...(problem === undefined ? {} : { problem }),
        };
    }));
}
//# sourceMappingURL=presets.js.map