import { chromium } from "playwright-core";
import { generateText, stepCountIs } from "ai";
import type { createOpenAI } from "@ai-sdk/openai";
export async function pad(
  api: ReturnType<typeof createOpenAI>,
  model: string,
  prompt: string,
) {
  const browser = await chromium.launch({
    channel: "msedge",
    headless: true,
    chromiumSandbox: true,
  });
  try {
    const page = await browser.newPage({
      offline: true,
      viewport: { width: 900, height: 600 },
      serviceWorkers: "block",
    });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(
      '<html lang="tr"><body style="padding:40px;font:22px Segoe UI"><h1>Talon • Not defteri</h1><textarea autofocus maxlength="5000" style="width:100%;height:370px;font:24px Segoe UI"></textarea></body></html>',
    );
    const field = page.locator("textarea");
    await field.focus();
    const snap = async () =>
      "data:image/png;base64," + (await page.screenshot()).toString("base64");
    let count = 0;
    const result = await generateText({
      model: api.responses(model),
      maxRetries: 0,
      stopWhen: stepCountIs(6),
      abortSignal: AbortSignal.timeout(80000),
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                "Sadece bu çevrimdışı not defterini computer aracı ile düzenle. Yazı alanı odakta. İşlem bitince Türkçe özetle. Görev: " +
                prompt,
            },
            { type: "image", image: await snap() },
          ],
        },
      ],
      tools: {
        computer: api.tools.computer({
          execute: async ({ actions, pendingSafetyChecks }) => {
            if (pendingSafetyChecks.length || actions.length > 12)
              throw Error("policy");
            for (const a of actions) {
              if (++count > 30) throw Error("limit");
              if (
                a.type === "click" &&
                a.button === "left" &&
                a.x >= 0 &&
                a.x < 900 &&
                a.y >= 0 &&
                a.y < 600
              )
                await page.mouse.click(a.x, a.y);
              else if (a.type === "type" && a.text.length <= 5000)
                await page.keyboard.insertText(a.text);
              else if (
                a.type === "keypress" &&
                a.keys.length === 1 &&
                /^(enter|backspace|tab)$/i.test(a.keys[0])
              )
                await page.keyboard.press(
                  (
                    {
                      enter: "Enter",
                      tab: "Tab",
                      backspace: "Backspace",
                    } as Record<string, string>
                  )[a.keys[0].toLowerCase()],
                );
              else if (a.type !== "screenshot") throw Error("policy");
            }
            return {
              output: {
                type: "computer_screenshot" as const,
                imageUrl: await snap(),
              },
            };
          },
        }),
      },
    });
    if (
      !count ||
      result.steps.some((s) => s.content.some((c) => c.type === "tool-error"))
    )
      throw Error("policy");
    return (
      "Not defteri · " +
      count +
      " adım\n\n" +
      ((await field.inputValue()) || "Alan boş.") +
      "\n\n" +
      (result.text || "Adım sınırına ulaşıldı.")
    );
  } finally {
    await browser.close();
  }
}
