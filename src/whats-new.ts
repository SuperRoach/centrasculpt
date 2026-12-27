/** Native disclosure supplies Enter/Space activation and expanded state semantics. */
export function mountWhatsNew(after: HTMLElement, markdown: string): HTMLDetailsElement {
  const panel = after.ownerDocument.createElement("details");
  panel.id = "whats-new";
  const heading = after.ownerDocument.createElement("summary");
  heading.textContent = "What's New";
  const history = after.ownerDocument.createElement("div");
  history.className = "whats-new-history";
  history.tabIndex = 0;
  history.setAttribute("role", "region");
  history.setAttribute("aria-label", "What's New history");
  // Preserve newest-first source order and all history without interpreting HTML.
  let list: HTMLUListElement | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim()) {
      list = null;
      continue;
    }
    const headingLine = /^###\s+(.+)$/.exec(line),
      bullet = /^-\s+(.+)$/.exec(line);
    if (bullet) {
      if (!list) {
        list = after.ownerDocument.createElement("ul");
        history.append(list);
      }
      const item = after.ownerDocument.createElement("li");
      item.textContent = bullet[1];
      list.append(item);
    } else {
      list = null;
      const item = after.ownerDocument.createElement(headingLine ? "h3" : "p");
      item.textContent = headingLine ? headingLine[1] : line;
      const version = headingLine && /^Pliant (\d+\.\d+\.\d+)\b/.exec(headingLine[1]);
      if (version) item.setAttribute("data-release", version[1]);
      history.append(item);
    }
  }
  panel.append(heading, history);
  panel.addEventListener("keydown", (event) => event.stopPropagation());
  after.after(panel);
  return panel;
}

const readKey = "pliant.whats-new.read";

// Capture this before mountInstall registers the first worker. Releases before
// 0.9.8 didn't record a version, so only offer the latest notes on that upgrade.
export function returningToPliant(base: string): boolean {
  try {
    return (
      navigator.serviceWorker?.controller?.scriptURL ===
        new URL(base + "sw.js", location.href).href ||
      localStorage.getItem("centra.guide.v1.desktop") !== null ||
      localStorage.getItem("centra.guide.v1.xr") !== null
    );
  } catch {
    return false;
  }
}

export function newerRelease(version: string, read: string) {
  return /^\d+\.\d+\.\d+$/.test(read) && version.localeCompare(read, "en", { numeric: true }) > 0;
}

export function mountReleaseNotice(panel: HTMLDetailsElement, version: string, returning: boolean) {
  const menu = document.getElementById("project-menu-toggle")!;
  const shortcut = document.querySelector<HTMLButtonElement>('[data-project-menu="whats-new"]')!;
  const dialog = document.querySelector<HTMLDialogElement>("#release-notes")!;
  const history = panel.querySelector<HTMLElement>(".whats-new-history")!;
  const releases = history.querySelectorAll<HTMLElement>("h3[data-release]");
  let read = version;
  try {
    const saved = localStorage.getItem(readKey);
    if (saved === null) {
      if (returning) read = releases[1]?.dataset.release ?? version;
      localStorage.setItem(readKey, read);
    } else if (newerRelease(version, saved)) {
      read = saved;
    }
  } catch {
    // Don't nag on every launch if the browser can't remember a dismissal.
    read = version;
  }

  function clear() {
    shortcut.hidden = true;
    menu.removeAttribute("data-news");
    menu.removeAttribute("aria-description");
    menu.removeAttribute("title");
  }
  function acknowledge() {
    if (shortcut.hidden) return;
    clear();
    try {
      // An older tab must never overwrite a newer acknowledgement.
      if (newerRelease(version, localStorage.getItem(readKey) ?? read))
        localStorage.setItem(readKey, version);
    } catch {
      // Storage may be revoked while the editor is open.
    }
  }
  function show() {
    if (shortcut.hidden) return;
    const notes = dialog.querySelector<HTMLElement>(".release-changes")!;
    for (const child of history.children) {
      if (
        child instanceof HTMLHeadingElement &&
        (!child.dataset.release || !newerRelease(child.dataset.release, read))
      )
        break;
      notes.append(child.cloneNode(true));
    }
    menu.focus({ preventScroll: true });
    dialog.showModal();
    acknowledge();
  }

  if (releases[0]?.dataset.release === version && newerRelease(version, read)) {
    shortcut.querySelector("span")!.textContent = version;
    shortcut.hidden = false;
    menu.dataset.news = version;
    menu.title = `What's new in Pliant ${version}`;
    menu.setAttribute("aria-description", menu.title);
    panel.addEventListener("toggle", () => {
      if (panel.open) acknowledge();
    });
    window.addEventListener("storage", (event) => {
      if (event.key === readKey && event.newValue && !newerRelease(version, event.newValue))
        clear();
    });
  }
  return show;
}
