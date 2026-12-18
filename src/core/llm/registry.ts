// Factory + Registry: builds the right adapter for a provider config. New
// protocols register a constructor here; nothing else in the app changes.

import { AnthropicAdapter } from "./adapters/anthropic";
import { OpenAICompatibleAdapter } from "./adapters/openai-compatible";
import type { ProtocolKind, ProviderAdapter, ProviderConfig } from "./types";

type AdapterCtor = (cfg: ProviderConfig) => ProviderAdapter;

const registry = new Map<ProtocolKind, AdapterCtor>([
  ["openai", (c) => new OpenAICompatibleAdapter(c)],
  ["anthropic", (c) => new AnthropicAdapter(c)],
]);

export function registerProtocol(kind: ProtocolKind, ctor: AdapterCtor): void {
  registry.set(kind, ctor);
}

export function createAdapter(cfg: ProviderConfig): ProviderAdapter {
  const ctor = registry.get(cfg.protocol);
  if (!ctor) throw new Error(`No adapter for protocol "${cfg.protocol}"`);
  return ctor(cfg);
}
