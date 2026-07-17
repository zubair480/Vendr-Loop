import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { generateStructured } from "../convex/lib/providers/akash";
import { zeroThreadUrl } from "../convex/lib/providers/zero";

const originalAkashMode = process.env.AKASHML_MODE;

afterEach(() => {
  if (originalAkashMode === undefined) delete process.env.AKASHML_MODE;
  else process.env.AKASHML_MODE = originalAkashMode;
});

describe("provider mock modes", () => {
  it("validates AkashML mock responses against the requested schema", async () => {
    process.env.AKASHML_MODE = "mock";
    const result = await generateStructured({
      schema: z.object({ answer: z.string(), count: z.number().int() }),
      model: "mock-model",
      system: "Return structured test data.",
      prompt: "Test",
      maxTokens: 100,
      mockResult: { answer: "ok", count: 2 },
    });
    expect(result).toMatchObject({ data: { answer: "ok", count: 2 }, model: "mock-model", mock: true });
  });

  it("rejects invalid AkashML mock data instead of bypassing validation", async () => {
    process.env.AKASHML_MODE = "mock";
    await expect(generateStructured({
      schema: z.object({ count: z.number().int() }),
      model: "mock-model",
      system: "Test",
      prompt: "Test",
      maxTokens: 100,
      mockResult: { count: 1.5 },
    })).rejects.toBeInstanceOf(z.ZodError);
  });

  it("creates a read-side-only Zero deep link from the RFC Message-ID", () => {
    process.env.ZERO_INBOX_URL = "https://app.zero.xyz/mail";
    expect(zeroThreadUrl("<deal-1@vendrloop.dev>")).toBe("https://app.zero.xyz/mail?messageId=%3Cdeal-1%40vendrloop.dev%3E");
  });
});
