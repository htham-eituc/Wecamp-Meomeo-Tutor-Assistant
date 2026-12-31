type Claims = Record<string, unknown>;
export function createSocketIdentity(verify: (token: string) => Promise<{ data: { claims: Claims } | null; error: unknown }>, issuer: string) {
  return async (token: string) => {
    const { data, error } = await verify(token);
    const c = data?.claims;
    if (error || !c || c.iss !== issuer || c.role !== 'authenticated' ||
      !(c.aud === 'authenticated' || Array.isArray(c.aud) && c.aud.includes('authenticated')) ||
      typeof c.sub !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(c.sub) ||
      typeof c.exp !== 'number' || !Number.isFinite(c.exp) || c.exp * 1000 <= Date.now() ||
      c.nbf !== undefined && (typeof c.nbf !== 'number' || c.nbf * 1000 > Date.now())) throw new Error('Invalid or expired access token.');
    return { userId: c.sub, expiresAt: c.exp * 1000 };
  };
}
