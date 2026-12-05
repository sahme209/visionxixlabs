export const invoke = () => Promise.reject(new Error("preview"));
export class Channel<T = unknown> { onmessage: (message: T) => void = () => {}; }
