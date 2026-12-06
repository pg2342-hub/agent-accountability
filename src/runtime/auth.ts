// The signed-in person's session token, for the session server. Set by the sign-in gate (src/account.tsx)
// when the hosted build has a Clerk key; otherwise requests go without one, as in local development.
let getToken: (() => Promise<string | null>) | null = null;
export const setTokenSource = (f: (() => Promise<string | null>) | null) => {
  getToken = f;
};
export const token = async () => (getToken ? await getToken() : null);
export async function authed(input: string, init: RequestInit = {}): Promise<Response> {
  const t = await token();
  return fetch(input, { ...init, headers: { ...(init.headers as Record<string, string>), ...(t ? { authorization: `Bearer ${t}` } : {}) } });
}
