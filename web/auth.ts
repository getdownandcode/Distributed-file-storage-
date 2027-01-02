import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
type Account = {
  user: string;
  workspace: string;
  role: string;
  owner?: boolean;
};
const el = (id: string) => document.getElementById(id)!;
async function post(path: string, data: unknown = {}) {
  const result = await fetch("/auth/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!result.ok) throw Error("Request failed");
  return result.json();
}
function action(id: string, status: string, task: () => Promise<void>) {
  const button = el(id) as HTMLButtonElement;
  button.onclick = async () => {
    button.disabled = true;
    el(status).textContent = "";
    try {
      await task();
    } catch {
      el(status).textContent =
        "Could not finish. Try again or open a fresh owner link.";
    } finally {
      button.disabled = false;
    }
  };
}
export async function authenticate(): Promise<Account | undefined> {
  const fragment = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  sessionStorage.removeItem("token");
  document.cookie = "session=; Path=/; Max-Age=0";
  const login = el("login");
  if (location.protocol === "http:")
    el("help").textContent =
      "Run npm run demo and open the one-time link from your terminal. Use localhost for passkey sign-in.";
  action("signin", "notice", async () => {
    const optionsJSON = await post("login/options");
    const credential = await startAuthentication({ optionsJSON });
    await post("login/verify", credential);
    location.reload();
  });
  try {
    if (fragment)
      await post("exchange", { token: decodeURIComponent(fragment) });
    const response = await fetch("/me");
    if (!response.ok) {
      login.hidden = false;
      return;
    }
    const account = (await response.json()) as Account;
    el("identity").textContent = account.user + " · " + account.role;
    el("logout").hidden = false;
    action("logout", "identity", async () => {
      await post("logout");
      location.reload();
    });
    if (account.owner) {
      el("security").hidden = false;
      action("register", "security-status", async () => {
        const optionsJSON = await post("register/options");
        const credential = await startRegistration({ optionsJSON });
        await post("register/verify", credential);
        el("security-status").textContent =
          "Passkey saved. Sign out to try it.";
      });
      action("reset", "security-status", async () => {
        if (
          !confirm(
            "Revoke all passkeys and sign out every browser for this account? You will need a fresh owner link.",
          )
        )
          return;
        await post("reset");
        location.reload();
      });
    }
    document.querySelector("main")!.hidden = false;
    return account;
  } catch {
    login.hidden = false;
    el("notice").textContent = fragment
      ? "This link is expired or already used. Request a new link."
      : "Could not reach File lab. Reload to retry.";
  }
}
