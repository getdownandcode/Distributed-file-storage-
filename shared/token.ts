const encoder = new TextEncoder();
async function signingKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
export async function issue(
  secret: string,
  user: string,
  workspace: string,
  expires = Date.now() + 3600000,
) {
  const data = [user, workspace, expires].join(".");
  const signature = await crypto.subtle.sign(
    "HMAC",
    await signingKey(secret),
    encoder.encode(data),
  );
  return data + "." + btoa(String.fromCharCode(...new Uint8Array(signature)));
}
export async function verify(secret: string, token: string) {
  const parts = token.split(".");
  if (parts.length !== 4 || !secret) return;
  const [user, workspace, expires, sig] = parts;
  if (!(Number(expires) > Date.now()) || !/^[a-zA-Z0-9+/]{43}=$/.test(sig))
    return;
  const bytes = Uint8Array.from(atob(sig), (c) => c.charCodeAt(0));
  if (
    await crypto.subtle.verify(
      "HMAC",
      await signingKey(secret),
      bytes,
      encoder.encode(parts.slice(0, 3).join(".")),
    )
  )
    return { user, workspace };
}
