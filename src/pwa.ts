type InstallPrompt = Event & {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
};

/** Register only a built release. Keeping the Vite development and agent
 * servers outside the worker prevents a cached editor masking code changes. */
export function mountInstall() {
  const abort = new AbortController();
  const { signal } = abort;
  const install = document.querySelector<HTMLButtonElement>("#install-app")!;
  const status = document.getElementById("offline-status")!;
  const menu = document.getElementById("project-menu")!;
  let prompt: InstallPrompt | undefined;
  const display = window.matchMedia("(display-mode: standalone)");
  let installed = display.matches || (navigator as Navigator & { standalone?: boolean }).standalone;
  const sync = () => {
    install.hidden = !!installed || !import.meta.env.PROD || !window.isSecureContext;
  };
  sync();
  window.addEventListener(
    "beforeinstallprompt",
    (e) => {
      if (!import.meta.env.PROD) return;
      e.preventDefault();
      prompt = e as InstallPrompt;
      sync();
    },
    { signal },
  );
  window.addEventListener(
    "appinstalled",
    () => {
      installed = true;
      prompt = undefined;
      sync();
    },
    { signal },
  );
  install.addEventListener(
    "click",
    async () => {
      menu.hidePopover();
      if (prompt) {
        const request = prompt;
        prompt = undefined;
        try {
          if ((await request.prompt()).outcome === "accepted") {
            installed = true;
            sync();
          }
          return;
        } catch {
          /* A consumed prompt can still be installed via the browser. */
        }
      }
      document.querySelector<HTMLDialogElement>("#install-guide")!.showModal();
    },
    { signal },
  );

  if (import.meta.env.PROD) {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) {
      status.textContent = "Offline mode unavailable";
    } else {
      status.textContent = "Preparing offline access…";
      const failed = () => {
        status.textContent = "Offline setup failed · reopen online";
      };
      void navigator.serviceWorker
        .register(import.meta.env.BASE_URL + "sw.js", { updateViaCache: "none" })
        .then((reg) => {
          const refresh = () => {
            if (reg.waiting && reg.active)
              status.textContent = "Update ready · close all Pliant Sculpt windows to apply";
            else if (reg.active?.state === "activated")
              status.textContent = navigator.onLine ? "Ready offline" : "Working offline";
          };
          const watch = () => {
            const worker = reg.installing ?? reg.waiting ?? reg.active;
            worker?.addEventListener(
              "statechange",
              () => {
                if (worker.state === "redundant" && !reg.active) failed();
                else refresh();
              },
              { signal },
            );
            refresh();
          };
          watch();
          reg.addEventListener("updatefound", watch, { signal });
          navigator.serviceWorker.addEventListener("controllerchange", refresh, { signal });
          window.addEventListener("online", refresh, { signal });
          window.addEventListener("offline", refresh, { signal });
        })
        .catch(failed);
    }
  }
  return () => abort.abort();
}
