// Provider logos for the provider pickers (from @lobehub/icons, MIT; the marks belong to their owners).
// Single-colour logos use currentColor, so they follow the theme like the other icons.

import anthropic from "@lobehub/icons-static-svg/icons/anthropic.svg?raw";
import deepseek from "@lobehub/icons-static-svg/icons/deepseek-color.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/gemini-color.svg?raw";
import groq from "@lobehub/icons-static-svg/icons/groq.svg?raw";
import lmstudio from "@lobehub/icons-static-svg/icons/lmstudio.svg?raw";
import ollama from "@lobehub/icons-static-svg/icons/ollama.svg?raw";
import openai from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import openrouter from "@lobehub/icons-static-svg/icons/openrouter.svg?raw";

// Drop the <title> (the option already shows the name) and the fixed 1em size.
const clean = (svg: string) => svg.replace(/<title>.*?<\/title>/, "").replace(/ (width|height)="1em"/g, "");

const LOGOS: Record<string, string> = Object.fromEntries(
  Object.entries({ anthropic, deepseek, gemini, groq, lmstudio, ollama, openai, openrouter }).map(([k, v]) => [k, clean(v)]),
);

/** Logo of a provider preset; a plug for OpenAI-compatible / custom servers (9router…). */
export function ProviderLogo({ preset, size = 16 }: { preset: string; size?: number }) {
  const svg = LOGOS[preset];
  if (!svg)
    return (
      <svg class="ic logo" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 22v-5" /><path d="M9 8V2" /><path d="M15 8V2" /><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
      </svg>
    );
  return <span class="logo" style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}
