export function guardedStream(response: Response) {
  if (
    !response.body ||
    !response.ok ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  )
    return response;
  const ids = new Map<string, string>();
  let buffer = "",
    total = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const encoder = new TextEncoder();
  function consume(
    controller: TransformStreamDefaultController<Uint8Array>,
    final = false,
  ) {
    const pieces = buffer.split(/\r?\n\r?\n/u);
    buffer = pieces.pop() ?? "";
    if (final && buffer.trim()) pieces.push(buffer);
    for (const piece of pieces) {
      if (!piece.trim()) continue;
      const id = piece.match(/^id: ?([^\r\n]+)$/mu)?.[1];
      if (id && /^data:/mu.test(piece)) {
        const old = ids.get(id);
        if (old === piece) continue;
        if (old !== undefined || ids.size >= 8192 || id.length > 256)
          throw Error("Akış sırası belirsiz.");
        ids.set(id, piece);
      }
      controller.enqueue(encoder.encode(piece + "\n\n"));
    }
  }
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > 8000000) throw Error("Akış sınırı aşıldı.");
        buffer += decoder.decode(chunk, { stream: true });
        consume(controller);
      },
      flush(controller) {
        buffer += decoder.decode();
        consume(controller, true);
      },
    }),
  );
  return new Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}
