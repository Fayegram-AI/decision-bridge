import { JevProvider } from '../../src/index.mjs';
import { defineDecisionProvider } from '../../src/custom/decision.mjs';

/** Runnable native delegation example; a new protocol must implement its own wire mapping. */
export function createProvider(options = {}) {
    const { model = 'project/jev-latest', ...connection } = options;
    const native = id => {
        if (id !== 'project/jev-latest') throw new TypeError('Unknown project model.');
        return 'jev-latest';
    };
    const backend = new JevProvider({ ...connection, model: native(model) });
    return defineDecisionProvider({
        name: 'project-decision-endpoint',
        defaultModel: model,
        probabilitySource: backend.probabilitySource,
        evaluate: (request, callOptions) => backend.evaluate({ ...request, model: native(request.model) }, callOptions),
        listModels: async () => ({ models: [{ name: model }] }),
        getCapabilities: id => backend.getCapabilities(native(id)),
    });
}
