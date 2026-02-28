import {
  createMistral,
  type MistralLanguageModelOptions,
} from '@ai-sdk/mistral';
import {
  generateText as generateAiText,
  type LanguageModelUsage,
  Output,
} from 'ai';
import type { z } from 'zod';

export type { ModelMessage } from 'ai';
export { z } from 'zod';

type GenArgs = Partial<Parameters<typeof generateAiText>[0]>;

export const defaultModelName = 'mistral-large-latest';

const mistral = createMistral({
  apiKey: process.env.MISTRAL_API_KEY,
});

export const getModel = (model: Parameters<typeof mistral.languageModel>[0]) =>
  mistral.languageModel(model);

export const generateObject = async <T>(
  args: GenArgs & { schema: z.ZodType<T> },
): Promise<T & { usage: LanguageModelUsage }> => {
  if (!args.messages) {
    throw new Error('No messages provided');
  }
  const response = await generateAiText({
    ...args,
    providerOptions: {
      mistral: {
        // reject outputs that don't strictly match the schema
        strictJsonSchema: true,
      } as MistralLanguageModelOptions,
    },
    output: Output.object({
      schema: args.schema,
    }),
    messages: args.messages,
    model: args.model ? args.model : getModel(defaultModelName),
    maxRetries: 0,
  });
  const res = response.output as z.infer<typeof args.schema>;
  return {
    ...res,
    usage: response.usage,
  } as T & { usage: LanguageModelUsage };
};

export const generateText = async (
  args: GenArgs,
): ReturnType<typeof generateAiText> => {
  if (!args.messages) {
    throw new Error('No messages provided');
  }
  const response = generateAiText({
    ...args,
    model: args.model ? args.model : getModel(defaultModelName),
    messages: args.messages,
    maxRetries: 0,
  });
  return response;
};
