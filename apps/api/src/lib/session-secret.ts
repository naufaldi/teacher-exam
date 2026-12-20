const MIN_SESSION_SECRET_LENGTH = 32

export function assertSessionSecretLength(
  secret: string | undefined = process.env["SESSION_SECRET"]
): void {
  if (secret === undefined || secret.length < MIN_SESSION_SECRET_LENGTH) {
    throw new Error("SESSION_SECRET must be at least 32 characters")
  }
}
