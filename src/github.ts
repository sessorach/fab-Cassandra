export interface Target {
  owner: string;
  repo: string;
  branch: string;
  dir: string;
}

export class GitHubError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const encode = (text: string) => btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(""));
const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

export interface RemoteFile {
  name: string;
  sha: string;
}

/** The few GitHub calls the app needs: list, read, write and delete files in one folder. */
export class GitHub {
  constructor(
    private target: Target,
    private token: string,
  ) {}

  private async call(method: string, path: string, body?: unknown) {
    const { owner, repo } = this.target;
    let res: Response;
    try {
      res = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
        method,
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new GitHubError(0, "Can't reach GitHub.");
    }
    if (res.ok) return res.json();
    const detail = await res.json().catch(() => ({}));
    if (res.status === 401) throw new GitHubError(401, "GitHub rejected the token. It may have expired.");
    if (res.headers.get("x-ratelimit-remaining") === "0") throw new GitHubError(429, "GitHub's hourly limit is used up. Try again later.");
    if (res.status === 403) throw new GitHubError(403, "This token can't write to the repo. It needs Contents: Read and write.");
    throw new GitHubError(res.status, detail.message ?? `GitHub error ${res.status}`);
  }

  private contents = (file: string) => `/contents/${[this.target.dir, file].filter(Boolean).join("/")}`;
  private ref = () => `?ref=${encodeURIComponent(this.target.branch)}`;

  /**
   * A missing folder means "nothing saved yet", but GitHub also answers 404 for
   * a repo it won't show us. Confirm the branch is visible before believing it,
   * or a bad token would look like every deck had been deleted.
   */
  private async missingMeansEmpty<T>(run: () => Promise<T>, empty: T): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (!(e instanceof GitHubError) || e.status !== 404) throw e;
      try {
        await this.call("GET", `/branches/${encodeURIComponent(this.target.branch)}`);
      } catch (e2) {
        if (e2 instanceof GitHubError && e2.status === 404) throw new GitHubError(404, `Can't see ${this.target.owner}/${this.target.repo} (branch ${this.target.branch}) with this token.`);
        throw e2;
      }
      return empty;
    }
  }

  list(folder: string): Promise<RemoteFile[]> {
    return this.missingMeansEmpty(() => this.call("GET", this.contents(folder) + this.ref()), []);
  }
  read(file: string): Promise<{ text: string; sha: string } | null> {
    return this.missingMeansEmpty(async () => {
      const f = await this.call("GET", this.contents(file) + this.ref());
      return { text: decode(f.content), sha: f.sha };
    }, null);
  }
  async write(file: string, text: string, message: string, sha?: string): Promise<string> {
    const r = await this.call("PUT", this.contents(file), { message, content: encode(text), branch: this.target.branch, sha });
    return r.content.sha;
  }
  async remove(file: string, message: string, sha: string) {
    await this.call("DELETE", this.contents(file), { message, sha, branch: this.target.branch });
  }
}
