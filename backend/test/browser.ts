import { expect } from "@jest/globals";

export const post = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
export const put = (body: unknown) => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** A cookie jar over fetch that never follows redirects. */
export class Browser {
  cookies = new Map<string, string>();
  constructor(
    private app: string,
    private headers: Record<string, string> = {},
  ) {}

  async fetch(target: string, init: RequestInit = {}) {
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(new URL(target, this.app), {
      redirect: "manual",
      ...init,
      headers: { ...this.headers, ...(init.headers as Record<string, string> | undefined), ...(cookie ? { cookie } : {}) },
    });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return res;
  }

  /** Signs in at the fake provider and returns the callback response. */
  async signIn(provider = "google") {
    const login = await this.fetch(`/api/auth/login/${provider}`);
    expect(login.status).toBe(302);
    const grant = await fetch(login.headers.get("location")!, { redirect: "manual" });
    expect(grant.status).toBe(302);
    return this.fetch(grant.headers.get("location")!);
  }

  async json<T = any>(target: string, init?: RequestInit): Promise<T> {
    return (await this.fetch(target, init)).json() as Promise<T>;
  }
}
