import OpenAI, { toFile } from "openai";
import { zodResponseFormat } from "openai/helpers/zod";

import { Meal } from "@application/entities/Meal";
import { MealsFileStorageGateway } from "@infra/gateways/MealsFileStorageGateway";
import { Injectable } from "@kernel/decorators/Injectable";
import { downloadFileFromURL } from "src/utils/downloadFileFromURL";
import z from "zod";
import { getImagePrompt } from "../prompts/getImagePrompt";
import { getTextPrompt } from "../prompts/getTextPrompt";

const mealSchema = z.object({
  name: z.string(),
  icon: z.string(),
  foods: z.array(
    z.object({
      name: z.string(),
      quantity: z.string(),
      calories: z.number(),
      carbohydrates: z.number(),
      fats: z.number(),
      proteins: z.number(),
    }),
  ),
});

@Injectable()
export class MealsAIGateway {
  constructor(
    private readonly mealsFileStorageGateway: MealsFileStorageGateway,
  ) {}

  private readonly client = new OpenAI();

  async processMeal(meal: Meal): Promise<MealsAIGateway.ProcessMealResult> {
    const mealFileURL = this.mealsFileStorageGateway.getFileURL(
      meal.inputFileKey,
    );

    if (meal.inputType === Meal.InputType.PICTURE) {
      const response = await this.client.chat.completions.create({
        model: "gpt-4.1-mini",
        response_format: zodResponseFormat(mealSchema, "meal"),
        messages: [
          {
            role: "system",
            content: getImagePrompt(),
          },
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: {
                  url: mealFileURL,
                  detail: "high",
                },
              },
              {
                type: "text",
                text: `Meal date: ${meal.createdAt}`,
              },
            ],
          },
        ],
      });

      const json = response.choices[0]?.message.content;

      if (!json) {
        console.error("OpenAI response:", JSON.stringify(response, null, 2));
        throw new Error(`Failed processing meal "${meal.id}"`);
      }

      const { success, data, error } = mealSchema.safeParse(JSON.parse(json));

      if (!success) {
        console.log("Zod error:", JSON.stringify(error.issues));
        console.error("OpenAI response:", JSON.stringify(response, null, 2));
        throw new Error(`Failed processing meal "${meal.id}"`);
      }

      return data;
    }

    const audioFile = await downloadFileFromURL(mealFileURL);

    const { text } = await this.client.audio.transcriptions.create({
      model: "gpt-4o-mini-transcribe",
      file: await toFile(audioFile, "audio.m4a", { type: "audio.m4a" }),
    });

    const response = await this.client.chat.completions.create({
      model: "gpt-4.1-mini",
      response_format: zodResponseFormat(mealSchema, "meal"),
      messages: [
        {
          role: "system",
          content: getTextPrompt(),
        },
        {
          role: "user",
          content: `Meal date: ${meal.createdAt}\n\nMeal: ${text}`,
        },
      ],
    });

    const json = response.choices[0]?.message.content;

    if (!json) {
      console.error("OpenAI response:", JSON.stringify(response, null, 2));
      throw new Error(`Failed processing meal "${meal.id}"`);
    }

    const { success, data, error } = mealSchema.safeParse(JSON.parse(json));

    if (!success) {
      console.log("Zod error:", JSON.stringify(error.issues));
      console.error("OpenAI response:", JSON.stringify(response, null, 2));
      throw new Error(`Failed processing meal "${meal.id}"`);
    }

    return data;
  }
}

export namespace MealsAIGateway {
  export type ProcessMealResult = {
    name: string;
    icon: string;
    foods: Meal.Food[];
  };
}
