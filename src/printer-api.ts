export type PrinterConnection = {
  server: "octoprint" | "moonraker";
  address: string;
  key: string;
  allowHttp: boolean;
};

function baseUrl({ address, allowHttp }: PrinterConnection) {
  const invalid = Error("Enter the printer server URL without a login, query or fragment.");
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw invalid;
  }
  if (
    !/^https?:\/\/[^/]/i.test(address) ||
    /[\s\\?#]/.test(address) ||
    url.username ||
    url.password
  )
    throw invalid;

  if (url.protocol === "http:") {
    // URL normalizes IP literals and checks each component before this test.
    const localName = /^(localhost|.+\.local)$/i;
    const v4 = /^(?:127\.\d+|10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/;
    const v6 = /^\[(?:::1|f[cd][a-f\d]{2}:[a-f\d:]+)\]$/i;
    if (![localName, v4, v6].some((local) => local.test(url.hostname))) {
      throw Error("Use HTTPS or enter a local IP address or .local hostname.");
    }
    if (!allowHttp) throw Error("Confirm that you trust this network before using HTTP.");
  }
  return url.href.replace(/\/+$/, "");
}

async function request(
  connection: PrinterConnection,
  path: string,
  signal: AbortSignal,
  body?: FormData,
) {
  const url = baseUrl(connection) + path;
  const key = connection.key.trim();
  if (/[^\x21-\x7e]/.test(key)) throw Error("Check the API key for spaces or invalid characters.");
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: key ? { "X-Api-Key": key } : {},
      signal,
      body,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
  } catch {
    if (signal.aborted) throw signal.reason;
    throw Error(
      "Cannot reach the server. Check the address, network access, certificate and CORS.",
    );
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403)
      throw Error("Access denied. Check the API key and printer permissions.");
    throw Error(`Printer server returned HTTP ${response.status}. Check the server and URL.`);
  }
  // Never render an error page or a remote exception as a printer response.
  try {
    const json = await response.json();
    if (connection.server === "moonraker") return json?.result ?? json;
    return json;
  } catch {
    throw Error("Expected printer JSON. Check the server type and its base URL.");
  }
}

export async function printerStatus(connection: PrinterConnection, signal: AbortSignal) {
  const octo = connection.server === "octoprint";
  const data = await request(
    connection,
    octo ? "/api/job" : "/printer/objects/query?print_stats&virtual_sdcard",
    signal,
  );
  const job = octo ? data : data?.status?.print_stats;
  if (typeof job?.state !== "string" || !job.state.trim())
    throw Error("Missing job status. Check the server type and printer connection.");
  const name = octo ? job.job?.file?.name : job.filename;
  const progress = octo ? job.progress?.completion : data.status.virtual_sdcard?.progress;
  const percent = Number.isFinite(progress) ? Math.round(progress * (octo ? 1 : 100)) : undefined;
  return {
    state: job.state.slice(0, 60),
    name: typeof name === "string" ? name.slice(0, 200) : "",
    percent: percent !== undefined && percent >= 0 && percent <= 100 ? percent : undefined,
  };
}

export async function uploadGcode(
  connection: PrinterConnection,
  file: File,
  signal: AbortSignal,
): Promise<string> {
  if (
    !file.size ||
    !/\.gcode$/i.test(file.name) ||
    (await file.slice(0, 1024).text()).includes("\0")
  )
    throw Error("Choose a non-empty text .gcode file from your slicer.");
  signal.throwIfAborted();
  // Avoid replacing a previous job, even on servers that overwrite by default.
  const base =
    file.name
      .slice(0, -6)
      .replace(/[^\w-]+/g, "-")
      .slice(0, 80) || "print";
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(6)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
  const name = `${base}-${suffix}.gcode`;
  const octo = connection.server === "octoprint";
  const body = new FormData();
  // Both services default to upload-only. Omit all print and selection fields.
  if (!octo) body.set("root", "gcodes");
  body.set("file", file, name);
  const result = await request(
    connection,
    octo ? "/api/files/local" : "/server/files/upload",
    signal,
    body,
  );
  if (result?.effectivePrint || result?.print_started || result?.print_queued)
    throw Error("The server reported a started or queued job. Check the printer immediately.");
  // OctoPrint 1.x uses files.local and 2.x uses file.
  const path = octo ? (result?.file ?? result?.files?.local)?.path : result?.item?.path;
  if (path !== name || (!octo && result?.item?.root !== "gcodes"))
    throw Error("The server did not confirm the uploaded file.");
  return name;
}
