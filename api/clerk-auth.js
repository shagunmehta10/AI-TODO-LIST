const unauthorized = () => Object.assign(new Error("Sign in to continue."), { statusCode: 401 });

export async function authenticateRequest(request, {
  secretKey = process.env.CLERK_SECRET_KEY,
  authorizedParties = (process.env.CLERK_AUTHORIZED_PARTIES ?? "")
    .split(",").map((value) => value.trim()).filter(Boolean),
} = {}) {
  const authorization = request.headers.authorization ?? "";
  const match = authorization.match(/^Bearer\\s+(.+)$/i);
  if (!match) throw unauthorized();
  if (!secretKey) {
    throw Object.assign(new Error("Authentication is not configured on the server."), { statusCode: 503 });
  }

  try {
    // Load Clerk's supported verifier only when authentication is enabled.
    const { verifyToken } = await import("@clerk/backend");
    const verified = await verifyToken(match[1], {
      secretKey,
      ...(authorizedParties.length ? { authorizedParties } : {}),
    });
    if (!verified?.sub) throw unauthorized();
    return { userId: verified.sub };
  } catch (error) {
    if (error.statusCode === 401) throw error;
    throw unauthorized();
  }
}
