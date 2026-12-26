import { assertProjectName } from "./project-files";

const type = "application/x-centra-sculpt";
type ShareHost = Partial<Pick<Navigator, "canShare" | "share">>;
export type EncodeCopy = (signal?: AbortSignal) => Promise<{ name: string; data: ArrayBuffer }>;

/** Probe file sharing with the actual extension and MIME type. Browsers that
 * accept URLs or images can still reject a .form. */
export function canShareForm(
  host: ShareHost,
  file = new File(["."], "Project.form", { type }),
): host is Required<ShareHost> {
  try {
    return typeof host.share === "function" && host.canShare?.({ files: [file] }) === true;
  } catch {
    return false;
  }
}

export async function prepareHandoffCopy(
  encode: EncodeCopy,
  signal: AbortSignal,
  host?: ShareHost,
) {
  signal.throwIfAborted();
  const { name, data } = await encode(signal);
  signal.throwIfAborted();
  assertProjectName(name);
  const file = new File([data], name, { type });
  // Encoding can outlast the original user activation. Only a separate press
  // on Share opens the system chooser, with this exact, verified snapshot.
  const share =
    host && canShareForm(host, file)
      ? () => {
          signal.throwIfAborted();
          return host.share({ files: [file] });
        }
      : undefined;
  return { file, share };
}
