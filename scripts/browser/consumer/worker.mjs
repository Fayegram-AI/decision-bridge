import { exerciseRoutes } from './exercise.mjs';

self.onmessage = async () => {
    try {
        await exerciseRoutes();
        self.postMessage({ ok: true });
    } catch (error) {
        self.postMessage({ ok: false, message: error.message });
    }
};
