import { z } from "zod";
export const googlePrefix = "talon-google:";
const secret = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[\x21-\x7e]+$/);
export const credential = z
  .object({
    client_id: z
      .string()
      .max(256)
      .regex(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/),
    client_secret: secret.optional(),
    refresh_token: secret,
  })
  .strict();
export function packGoogle(client: string, secret: string, token: string) {
  const result = credential.safeParse({
    client_id: client.trim(),
    client_secret: secret.trim() || undefined,
    refresh_token: token.trim(),
  });
  if (!result.success)
    throw "Google OAuth istemci kimliği ve yenileme bilgilerini kontrol edin.";
  const packed = googlePrefix + JSON.stringify(result.data);
  if (packed.length > 1200)
    throw "OAuth bilgileri Windows kasası için çok uzun.";
  return packed;
}
