import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("./scopedInboxServer.js", import.meta.url));
const connectionParameters = new Set(["sslmode", "ssl", "connect_timeout", "application_name", "fallback_application_name"]);

export function sameInboxDatabase(publicConnection, inboxConnection, publicDefaultPort = "5432") {
  try {
    const primary = new URL(publicConnection);
    const limited = new URL(inboxConnection);
    const project = (username) => username.includes(".") ? username.slice(username.lastIndexOf(".") + 1) : "";
    const publicUser = decodeURIComponent(primary.username);
    const inboxUser = decodeURIComponent(limited.username);
    return [primary, limited].every((url) => ["postgres:", "postgresql:"].includes(url.protocol)
      && url.hostname && !url.hostname.includes("%") && url.username && url.pathname.length > 1
      && [...url.searchParams.keys()].every((key) => connectionParameters.has(key)))
      && primary.hostname === limited.hostname && (primary.port || publicDefaultPort) === (limited.port || "5432")
      && primary.pathname === limited.pathname && publicUser !== inboxUser
      && project(publicUser) === project(inboxUser);
  } catch {
    return false;
  }
}

export function createLocalInbox(env = process.env) {
  const connection = env.OPTIMOVE_INBOX_DATABASE_URL;
  const configured = Boolean(connection);
  let child;
  let endpoint;
  let retry;
  let running = false;
  let restartAfterStop = false;

  function start() {
    if (!configured || running) return;
    if (!sameInboxDatabase(env.DATABASE_URL, connection, env.PGPORT || "5432")) {
      console.warn("[scoped-inbox] restricted login must target the same application database");
      return;
    }
    running = true;
    if (child) restartAfterStop = true;
    else launch();
  }

  function launch() {
    const key = randomBytes(32).toString("base64url");
    const processEnv = {
      NODE_ENV: env.NODE_ENV,
      SYSTEMROOT: env.SYSTEMROOT,
      DOTENV_CONFIG_PATH: process.platform === "win32" ? "NUL" : "/dev/null",
      DATABASE_URL: connection,
      PG_POOL_MAX: "3",
      PORT: "0",
      MESSAGES_SCOPED_SEND_ENABLED: "true",
      OPTIMOVE_INBOX_INTERNAL_KEY: key,
    };
    child = fork(entry, [], {
      env: processEnv, execArgv: [], stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    const processRef = child;
    const deadline = setTimeout(() => processRef.kill(), 12000);
    deadline.unref();
    processRef.once("message", (message) => {
      const { type, port } = message ?? {};
      if (!running || type !== "scoped-inbox-ready" || !Number.isInteger(port) || port < 1 || port > 65535) return;
      clearTimeout(deadline);
      endpoint = { origin: "http://127.0.0.1:" + port, key };
    });
    processRef.on("error", () => console.warn("[scoped-inbox] local process unavailable"));
    processRef.once("close", () => {
      clearTimeout(deadline);
      endpoint = undefined;
      child = undefined;
      if (running) {
        retry = setTimeout(launch, restartAfterStop ? 0 : 30000);
        restartAfterStop = false;
        retry.unref();
      }
    });
  }

  function stop() {
    running = false;
    restartAfterStop = false;
    endpoint = undefined;
    clearTimeout(retry);
    if (!child) return;
    const processRef = child;
    const deadline = setTimeout(() => processRef.kill("SIGKILL"), 5000);
    deadline.unref();
    processRef.once("close", () => clearTimeout(deadline));
    if (processRef.connected) processRef.disconnect();
  }

  return { configured, start, stop, endpoint: () => endpoint };
}

export const localInbox = createLocalInbox();
