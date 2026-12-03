import { useState } from "react";
import {
  type Account,
  type ArchiveAccount,
  archiveAccountNames,
  archiveAccounts,
  platforms,
  platformNames,
} from "@/lib/publisher/presets";
import { Button } from "@/components/arc/button/button";
import PublisherSteady from "./PublisherSteady";

export interface Connection {
  id: string;
  platform: Account;
  action: "connect" | "disconnect";
  state: "queued" | "working" | "succeeded" | "failed" | "cancelled";
  confirmed: number;
  message: string | null;
}
interface Props {
  online: boolean;
  connected: Account[];
  /** Connected browser accounts whose profile on the laptop has lost its sign-in. */
  signedOut: Account[];
  connections: Connection[];
  request: (path: string, body?: unknown) => Promise<unknown>;
  refresh: () => Promise<void>;
  onError: (message: string) => void;
}
function isArchive(account: Account): account is ArchiveAccount {
  return (archiveAccounts as readonly Account[]).includes(account);
}
function labelOf(account: Account): string {
  if (account === "grain") return "Grain / Bluesky";
  if (isArchive(account)) return archiveAccountNames[account];
  return platformNames[account];
}
/** What the laptop is asking the owner to do, with its address copyable and its link clickable. */
function HelperMessage({ text }: { text: string }) {
  return (
    <p className="publisher-note">
      {text.split(/(https:\/\/\S+)/).map((part, i) =>
        part.startsWith("https://") ? (
          <a key={i} href={part} target="_blank" rel="noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}
export default function PublisherConnections({
  online,
  connected,
  signedOut,
  connections,
  request,
  refresh,
  onError,
}: Props) {
  const [busy, setBusy] = useState(false);
  const active = connections.find((c) => c.state === "queued" || c.state === "working");
  async function send(path: string, body: unknown) {
    setBusy(true);
    onError("");
    try {
      await request(path, body);
      await refresh();
      return true;
    } catch (error) {
      onError(error instanceof Error ? error.message : "Connection failed");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="publisher-accounts" aria-label="Publishing accounts">
      <h1 className="publisher-hidden">Accounts</h1>
      {[...platforms.filter((p) => p !== "bluesky"), ...archiveAccounts].map((platform: Account) => {
        const label = labelOf(platform);
        const ready = connected.includes(platform);
        // Its profile on the laptop lost the sign-in. Sign in opens the same window as Connect without disconnecting,
        // so its queued posts stay queued.
        const lost = ready && signedOut.includes(platform);
        const latest = connections.find(
          (c) => c.platform === platform || (platform === "grain" && c.platform === "bluesky"),
        );
        const current =
          active && (active.platform === platform || (platform === "grain" && active.platform === "bluesky"));
        let status = ready ? "Connected" : "Not connected";
        let tone: "ok" | "busy" | "bad" | undefined = ready ? "ok" : undefined;
        if (lost) {
          status = "Signed out";
          tone = "bad";
        }
        if (current) {
          status = "Connecting…";
          tone = "busy";
          if (active.state === "queued") status = "Waiting for laptop…";
          else if (active.action === "disconnect") status = "Disconnecting…";
          else if (lost) status = "Signing in…";
        }
        const connecting = current && active.state === "working" && active.action === "connect";
        const problem = !current && latest?.state === "failed" ? latest.message : null;
        return (
          <div className="publisher-account" key={platform}>
            <div className="publisher-account-row">
              <div>
                <span className="publisher-account-name" title={label}>
                  {label}
                </span>
                {/* Its state, and why it couldn't connect, on a line that's always there; a long one opens. */}
                {problem ? (
                  <details className="publisher-account-problem">
                    <summary>
                      <span role="status">
                        {status} · {problem}
                      </span>
                    </summary>
                  </details>
                ) : (
                  <span className="publisher-note publisher-account-status" data-tone={tone}>
                    {status}
                  </span>
                )}
              </div>
              {lost && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!online || busy || !!active}
                  onClick={() => void send("accounts", { platform, action: "connect" })}
                >
                  Sign in
                </Button>
              )}
              <Button
                variant={ready ? "danger" : "secondary"}
                size="sm"
                disabled={!online || busy || !!active}
                onClick={() => {
                  if (ready) {
                    const after = isArchive(platform)
                      ? "Uploads stop until you reconnect."
                      : "Queued posts wait until you reconnect.";
                    if (confirm(`Disconnect ${label}? ${after}`))
                      void send("accounts", { platform, action: "disconnect" });
                  } else void send("accounts", { platform, action: "connect" });
                }}
              >
                <PublisherSteady among={["Disconnect"]}>{ready ? "Disconnect" : "Connect"}</PublisherSteady>
              </Button>
            </div>
            {/* Over the accounts under it, which wait meanwhile, rather than among them. */}
            {current && (
              <div className="publisher-account-actions">
                {connecting && platform === "grain" && (
                  <p className="publisher-note">Authorize Grain and Bluesky in the browser window on your laptop.</p>
                )}
                {connecting && platform === "farcaster" && (
                  <p className="publisher-note">Approve the posting key in the Chrome window on your laptop.</p>
                )}
                {connecting && platform === "lens" && active.message && <HelperMessage text={active.message} />}
                {connecting && !["grain", "farcaster", "lens"].includes(platform) && (
                  <>
                    <p className="publisher-note">
                      {isArchive(platform)
                        ? "Sign in in the Chrome window on your laptop and switch to the archive channel, not the one you post to, then finish here."
                        : "Sign in in the Chrome window on your laptop, then finish here."}
                    </p>
                    <Button
                      size="sm"
                      disabled={busy || !!active.confirmed}
                      onClick={() => void send(`accounts/${active.id}`, { action: "finish" })}
                    >
                      {active.confirmed ? "Saving session…" : "Finish sign-in"}
                    </Button>
                  </>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void send(`accounts/${active.id}`, { action: "cancel" })}
                >
                  Cancel
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
