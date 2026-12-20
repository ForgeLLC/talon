import { z } from "zod";
import { speechProfile } from "../../src/speech";
import { googlePrefix } from "../../src/ModelOAuth";

export const routeConfig = z.strictObject({
  target: speechProfile,
  key: z
    .string()
    .max(1200)
    .regex(/^[\x21-\x7e]*$/)
    .refine((k) => !k.startsWith(googlePrefix)),
  useSaved: z.boolean(),
});
export const speechRequest = z.union([
  z.strictObject({
    type: z.literal("speechService"),
    action: z.enum(["saveRoute", "removeRoute", "inspectRoute"]),
    role: z.enum(["primary", "backup"]),
    config: routeConfig.optional(),
  }),
  z.strictObject({
    type: z.literal("speechService"),
    action: z.literal("routed"),
    wav: z.string().max(1920060).base64(),
  }),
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
