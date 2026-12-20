import { z } from "zod";
import { speechProfile } from "../../src/speech";
import { googlePrefix } from "../../src/ModelOAuth";

export const speechRequest = z.union([
  z.strictObject({
    type: z.literal("speechService"),
    action: z.enum(["googleConnect", "googleForget"]),
    target: speechProfile,
    client: z.string().max(256),
    secret: z.string().max(1024),
  }),
  z.strictObject({
    type: z.literal("speechService"),
    target: speechProfile,
    key: z
      .string()
      .max(1200)
      .regex(/^[\x21-\x7e]*$/)
      .refine((key) => !key.startsWith(googlePrefix)),
    useSaved: z.boolean().optional(),
    wav: z.string().max(1920060).base64(),
  }),
]);
