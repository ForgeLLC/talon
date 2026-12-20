export interface DockQuestion {
  message: string;
  edit?: () => void;
  finish: (accepted: boolean) => void;
}

let pending: DockQuestion | undefined;
let display: ((question?: DockQuestion) => void) | undefined;

export function registerQuestions(render: (question?: DockQuestion) => void) {
  display = render;
  const dismiss = () => pending?.finish(false);
  window.addEventListener("talon-stop-review", dismiss);
  window.addEventListener("talon-lock", dismiss);
  return () => {
    window.removeEventListener("talon-stop-review", dismiss);
    window.removeEventListener("talon-lock", dismiss);
    display = undefined;
    dismiss();
  };
}

export function askDock(message: string, edit?: () => void): Promise<boolean> {
  if (pending) return Promise.resolve(false);
  if (!display) {
    if (
      typeof document !== "undefined" &&
      document.querySelector?.(".floating")
    )
      return Promise.resolve(false);
    return Promise.resolve(confirm(message));
  }
  return new Promise((resolve) => {
    const question: DockQuestion = {
      message,
      edit,
      finish(accepted) {
        if (pending !== question) return;
        pending = undefined;
        display?.();
        resolve(accepted);
      },
    };
    pending = question;
    display?.(question);
  });
}
