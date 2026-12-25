// The few calls of GitHub's REST API the workflows need. fetch can be replaced in tests.
export function github({ repository, token, fetch = globalThis.fetch, base = "https://api.github.com", waitMs = 5_000 }) {
  /** Reads again when GitHub stumbles. Writes go out once only: a lost answer does not mean that nothing happened. */
  async function send(url, options) {
    for (let attempt = 1; ; attempt++) {
      const last = options.method !== "GET" || attempt === 3;
      const response = await fetch(url, options).catch((error) => {
        if (last) throw error;
      });
      if (response && (last || response.status < 500)) return response;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  async function request(path, { method = "GET", body, repo = repository, allow = [], text = false } = {}) {
    const response = await send(`${base}/repos/${repo}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (allow.includes(response.status)) return undefined;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${repo}${path}.`);
    if (text) return response.text();
    return response.status === 204 ? undefined : response.json();
  }

  async function list(path, { repo, pages = 10, key } = {}) {
    const all = [];
    for (let page = 1; page <= pages; page++) {
      const result = await request(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`, { repo });
      const items = key ? result[key] : result;
      all.push(...items);
      if (items.length < 100) break;
    }
    return all;
  }

  return { repository, request, list };
}
