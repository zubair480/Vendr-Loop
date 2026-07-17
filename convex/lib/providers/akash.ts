"use node";

import { z } from "zod";
import { AKASH_BASE_URL, AKASH_TEMPERATURE, AKASH_TIMEOUT_MS } from "../models";

const responseSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).optional(),
});

export class AkashValidationError extends Error {
  constructor(message: string, readonly issues: string) {
    super(message);
  }
}

export type StructuredResult<T> = {
  data: T;
  model: string;
  requestId?: string;
  promptTokens: number;
  completionTokens: number;
  attempts: number;
  mock: boolean;
};

function contentJson(content: string): unknown {
  const trimmed = content.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
  return JSON.parse(fenced ?? trimmed);
}

export async function generateStructured<T>(options: {
  model: string;
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  maxTokens: number;
  mockResult: T;
}): Promise<StructuredResult<T>> {
  if (process.env.AKASH_MODE === "mock" || process.env.AKASHML_MODE === "mock") {
    return { data: options.schema.parse(options.mockResult), model: options.model, promptTokens: 0, completionTokens: 0, attempts: 1, mock: true };
  }
  const apiKey = process.env.AKASH_API_KEY;
  if (!apiKey) throw new Error("AKASH_API_KEY is required");
  const endpoint = `${(process.env.AKASH_BASE_URL ?? AKASH_BASE_URL).replace(/\/$/, "")}/chat/completions`;
  let validationFeedback = "";
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: options.model,
        messages: [
          { role: "system", content: options.system },
          { role: "user", content: `${options.prompt}${validationFeedback}` },
        ],
        temperature: AKASH_TEMPERATURE,
        max_tokens: options.maxTokens,
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(AKASH_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = (await response.text()).slice(0, 2_000);
      throw new Error(`AkashML returned ${response.status}: ${body}`);
    }
    const completion = responseSchema.parse(await response.json());
    totalPromptTokens += completion.usage?.prompt_tokens ?? 0;
    totalCompletionTokens += completion.usage?.completion_tokens ?? 0;
    try {
      const data = options.schema.parse(contentJson(completion.choices[0]!.message.content));
      return {
        data,
        model: completion.model ?? options.model,
        requestId: completion.id,
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        attempts: attempt,
        mock: false,
      };
    } catch (error) {
      const issues = error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error);
      if (attempt === 2) throw new AkashValidationError("AkashML output failed schema validation twice", issues);
      validationFeedback = `\n\nYour previous JSON failed validation. Correct every error and return the full object again:\n${issues}`;
    }
  }
  throw new Error("Unreachable AkashML generation state");
}
