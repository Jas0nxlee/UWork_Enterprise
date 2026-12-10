export class RemoteError extends Error {
  constructor(readonly code: string, message: string, readonly details: { reason?: string; outcome?: string; status?: number }, options?: ErrorOptions) {
    super(message, options);
  }
}
