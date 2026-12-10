export class IdentityError extends Error {
  constructor(readonly reason: string, message: string, readonly status?: number) {
    super(message);
    this.name = 'IdentityError';
  }
}
