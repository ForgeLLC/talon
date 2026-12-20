import { ui } from "./locale";
import { Dialog } from "radix-ui";
import type { DockQuestion } from "./dockQuestion";

export function DockApproval({ question }: { question: DockQuestion }) {
  const [heading, ...lines] = question.message.split("\n");
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) question.finish(false);
      }}
    >
      <Dialog.Portal>
        <Dialog.Content
          className="dockApproval"
          onEscapeKeyDown={(e) => {
            e.stopPropagation();
            question.finish(false);
          }}
        >
          <section>
            <Dialog.Title>
              {lines.length && heading.length < 55
                ? ui(heading)
                : ui("İşlemi doğrula")}
            </Dialog.Title>
            <Dialog.Description tabIndex={-1}>
              {lines.length && heading.length < 55
                ? lines.join("\n").trim()
                : ui(question.message)}
            </Dialog.Description>
          </section>
          <footer>
            <button onClick={() => question.finish(false)}>
              {ui("Vazgeç")}
            </button>
            {question.edit && (
              <button
                onClick={() => {
                  question.finish(false);
                  question.edit?.();
                }}
              >
                {ui("Düzelt")}{" "}
              </button>
            )}
            <button onClick={() => question.finish(true)}>
              {ui("Onayla")}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
