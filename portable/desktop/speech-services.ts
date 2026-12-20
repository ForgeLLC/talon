import { z } from "zod";
import { speechProfile } from "../../src/speech";
import { googlePrefix } from "../../src/ModelOAuth";

export const speechRequest = z.strictObject({
  type: z.literal("speechService"),
  target: speechProfile,
  key: z
    .string()
    .max(1200)
    .regex(/^[\x21-\x7e]*$/)
    .refine((key) => !key.startsWith(googlePrefix)),
  wav: z.string().max(1920060).base64(),
});
