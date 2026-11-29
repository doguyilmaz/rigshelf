import { Context, Effect, Layer, Schema } from 'effect';

export class SecretError extends Schema.TaggedError<SecretError>()('SecretError', {
  message: Schema.String,
}) {}

const SERVICE = 'rigshelf';
export const secretNames = ['anthropic', 'openai', 'gemini', 'openrouter', 'github'] as const;
export type SecretName = (typeof secretNames)[number] | `connection-${string}`;

/** Environment fallbacks, so keys already exported in a shell keep working. */
const environmentNames: Record<string, string[]> = {
  anthropic: ['RIGSHELF_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY'],
  openai: ['RIGSHELF_OPENAI_API_KEY', 'OPENAI_API_KEY'],
  gemini: ['RIGSHELF_GEMINI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openrouter: ['RIGSHELF_OPENROUTER_API_KEY', 'OPENROUTER_API_KEY'],
  github: ['RIGSHELF_GITHUB_TOKEN', 'GITHUB_TOKEN'],
};

export function isSecretName(value: string): value is SecretName {
  return (
    (secretNames as readonly string[]).includes(value) ||
    /^connection-[a-z0-9][a-z0-9-]{0,62}$/.test(value)
  );
}

export class Secrets extends Context.Service<
  Secrets,
  {
    readonly get: (name: SecretName) => Effect.Effect<string | undefined>;
    readonly set: (name: SecretName, value: string) => Effect.Effect<void, SecretError>;
    readonly remove: (name: SecretName) => Effect.Effect<void, SecretError>;
    /** Where a key comes from, never its value. */
    readonly status: (name: SecretName) => Effect.Effect<'keychain' | 'environment' | 'missing'>;
  }
>()('rigshelf/services/Secrets') {
  /** OS keychain through Bun.secrets (Keychain, libsecret, Credential Manager). */
  static readonly layer = Layer.succeed(Secrets, {
    get: (name) =>
      Effect.promise(async () => {
        const stored = await Bun.secrets.get({ service: SERVICE, name }).catch(() => null);
        if (stored) return stored;
        for (const variable of environmentNames[name] ?? [])
          if (process.env[variable]) return process.env[variable];
        return undefined;
      }),
    set: (name, value) =>
      Effect.tryPromise({
        try: () => Bun.secrets.set({ service: SERVICE, name, value: value.trim() }),
        catch: () => new SecretError({ message: 'The system keychain refused to store this key.' }),
      }),
    remove: (name) =>
      Effect.tryPromise({
        try: async () => {
          await Bun.secrets.delete({ service: SERVICE, name });
        },
        catch: () =>
          new SecretError({ message: 'The system keychain refused to remove this key.' }),
      }),
    status: (name) =>
      Effect.promise(async () => {
        if (await Bun.secrets.get({ service: SERVICE, name }).catch(() => null)) return 'keychain';
        return (environmentNames[name] ?? []).some((variable) => process.env[variable])
          ? 'environment'
          : 'missing';
      }),
  });

  /** In-memory keys for tests. */
  static readonly memory = (initial: Record<string, string> = {}) => {
    const values = new Map(Object.entries(initial));
    return Layer.succeed(Secrets, {
      get: (name) => Effect.sync(() => values.get(name)),
      set: (name, value) => Effect.sync(() => void values.set(name, value)),
      remove: (name) => Effect.sync(() => void values.delete(name)),
      status: (name) => Effect.sync(() => (values.has(name) ? 'keychain' : 'missing')),
    });
  };
}
