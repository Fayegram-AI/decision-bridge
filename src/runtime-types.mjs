// Web applications can pass SDK inputs across same-origin windows with distinct intrinsics.
const objectSource = Function.prototype.toString.call(Object);

export function isRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) return true;
    if (Object.getPrototypeOf(prototype) !== null) return false;
    // A foreign Object.prototype owns its realm's native Object constructor.
    const constructor = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
    return typeof constructor === 'function' && Function.prototype.toString.call(constructor) === objectSource &&
        Object.getOwnPropertyDescriptor(constructor, 'prototype')?.value === prototype;
}

/** Web IDL getters recognize native instances across realms without trusting a caller's tag. */
export function isPlatformInstance(value, constructor, property) {
    const getter = Object.getOwnPropertyDescriptor(constructor.prototype, property)?.get;
    if (!getter) return value instanceof constructor;
    try { getter.call(value); return true; }
    catch { return false; }
}
