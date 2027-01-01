import { SignJWT, jwtVerify } from "jose";

const issuer = "file-lab";
const audience = "file-lab-api";
const key = (secret: string) => new TextEncoder().encode(secret);

export async function issue(
  secret: string,
  user: string,
  workspace: string,
  expires = Date.now() + 3600000,
) {
  if (!secret) throw Error("Missing signing secret");
  return new SignJWT({ workspace })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(user)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expires / 1000))
    .sign(key(secret));
}
export async function verify(secret: string, token: string) {
  if (!secret || token.length > 4096) return;
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      algorithms: ["HS256"],
      issuer,
      audience,
      typ: "JWT",
      requiredClaims: ["exp", "iat", "sub", "workspace"],
      maxTokenAge: "1h",
    });
    const { sub: user, workspace } = payload;
    if (
      typeof user === "string" &&
      user &&
      typeof workspace === "string" &&
      workspace
    )
      return { user, workspace };
  } catch {
    // Malformed, expired and forged tokens all fail closed.
    return;
  }
}
