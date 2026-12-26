import { afterEach, describe, expect, it } from "bun:test";
import {
  API_CONTRACT_VERSION,
  API_VERSION_HEADER,
  healthSchema,
} from "@killingit/shared";
import type { AuthState } from "./auth/auth0";
import { fetchFileAuthed, fetchJsonAuthed, requestParsed } from "./fetchAuthed";
import { ApiError } from "./fetchJson";
import { isAbortError } from "./requestAbort";

function fakeAuth(getToken: AuthState["getToken"]): AuthState {
  return {
    isAuthenticated: true,
    isLoading: false,
    login: () => Promise.resolve(),
    logout: () => Promise.resolve(),
    getToken,
  };
}

describe("fetchJsonAuthed", () => {
  let originalFetch: typeof fetch;
  let captured: RequestInit[] = [];

  afterEach(() => {
    globalThis.fetch = originalFetch;
    captured = [];
  });

  function stubFetch(...responses: Response[]) {
    originalFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
      captured.push(init ?? {});
      const response = responses.shift() ?? jsonResponse({ ok: true }, 200);
      return Promise.resolve(response);
    }) as unknown as typeof fetch;
  }

  function jsonResponse(body: unknown, status: number): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("attaches a bearer token when the user is signed in", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    const result = await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth);

    expect(result).toEqual({ ok: true });
    const headers = captured[0]?.headers as Headers;
    expect(headers.get("authorization")).toBe("Bearer test-token");
    expect(headers.get(API_VERSION_HEADER)).toBe(String(API_CONTRACT_VERSION));
  });

  it("does not attach a token when getToken returns undefined", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve(undefined));

    await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth);

    const headers = captured[0]?.headers as Headers;
    expect(headers.get("authorization")).toBeNull();
  });

  it("serialises a json option into the body and content type", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    await fetchJsonAuthed<{ ok: boolean }>(
      "/api/coaching/plan/generate",
      auth,
      {
        method: "POST",
        json: { today: "2026-11-17", mode: "auto" },
      },
    );

    const headers = captured[0]?.headers as Headers;
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("authorization")).toBe("Bearer test-token");
    expect(captured[0]?.body).toBe(
      JSON.stringify({ today: "2026-11-17", mode: "auto" }),
    );
    expect(captured[0]).not.toHaveProperty("json");
  });

  it("sends no body when the json option is omitted", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth, {
      method: "DELETE",
    });

    const headers = captured[0]?.headers as Headers;
    expect(headers.get("content-type")).toBeNull();
    expect(captured[0]?.body).toBeUndefined();
  });

  it("renews once and retries when the API rejects the cached token", async () => {
    stubFetch(
      new Response("Unauthorized", { status: 401 }),
      jsonResponse({ ok: true }, 200),
    );
    const calls: Array<{ forceRefresh?: boolean } | undefined> = [];
    const auth = fakeAuth((options) => {
      calls.push(options);
      return Promise.resolve(
        options?.forceRefresh ? "fresh-token" : "stale-token",
      );
    });

    const result = await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth);

    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([undefined, { forceRefresh: true }]);
    expect(captured).toHaveLength(2);
    expect((captured[1]?.headers as Headers).get("authorization")).toBe(
      "Bearer fresh-token",
    );
  });

  it("does not retry other API failures", async () => {
    stubFetch(new Response("Server error", { status: 500 }));
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    let caught: unknown;
    try {
      await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(captured).toHaveLength(1);
  });

  it("surfaces a third-party credential failure without renewing the session", async () => {
    stubFetch(
      jsonResponse(
        {
          error: {
            code: "llm_key_invalid",
            message: "invalid OpenRouter API key",
          },
        },
        422,
      ),
    );
    const calls: Array<{ forceRefresh?: boolean } | undefined> = [];
    const auth = fakeAuth((options) => {
      calls.push(options);
      return Promise.resolve("test-token");
    });

    let caught: unknown;
    try {
      await fetchJsonAuthed<{ ok: boolean }>("/api/coaching/plan", auth);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).code).toBe("llm_key_invalid");
    expect((caught as Error).message).toBe("invalid OpenRouter API key");
    // A rejected key is the athlete's to fix in Settings, not an expired
    // session, so the client must not renew and retry the request.
    expect(calls).toEqual([undefined]);
    expect(captured).toHaveLength(1);
  });

  it("surfaces the original 401 when a refresh returns no token", async () => {
    stubFetch(new Response("Unauthorized", { status: 401 }));
    const auth = fakeAuth((options) =>
      Promise.resolve(options?.forceRefresh ? undefined : "stale-token"),
    );

    let caught: unknown;
    try {
      await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(captured).toHaveLength(1);
  });

  it("forwards the request signal to fetch", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));
    const controller = new AbortController();

    await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth, {
      signal: controller.signal,
    });

    expect(captured[0]?.signal).toBe(controller.signal);
  });

  it("does not fetch when the signal is already aborted", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));
    const controller = new AbortController();
    controller.abort();

    let caught: unknown;
    try {
      await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth, {
        signal: controller.signal,
      });
    } catch (error) {
      caught = error;
    }

    expect(isAbortError(caught)).toBe(true);
    expect(captured).toHaveLength(0);
  });

  it("does not renew a token after the request was aborted", async () => {
    const controller = new AbortController();
    originalFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
      captured.push(init ?? {});
      controller.abort();
      return Promise.resolve(new Response("Unauthorized", { status: 401 }));
    }) as unknown as typeof fetch;
    const calls: Array<{ forceRefresh?: boolean } | undefined> = [];
    const auth = fakeAuth((options) => {
      calls.push(options);
      return Promise.resolve("test-token");
    });

    let caught: unknown;
    try {
      await fetchJsonAuthed<{ ok: boolean }>("/api/me", auth, {
        signal: controller.signal,
      });
    } catch (error) {
      caught = error;
    }

    expect(isAbortError(caught)).toBe(true);
    expect(captured).toHaveLength(1);
    expect(calls).toEqual([undefined]);
  });
});

describe("requestParsed", () => {
  const HEALTH_PAYLOAD = {
    status: "ok",
    service: "killingit-api",
    version: "0.1.0",
    timestamp: "2026-11-15T00:00:00.000Z",
  };
  let originalFetch: typeof fetch;
  let captured: RequestInit[] = [];

  afterEach(() => {
    globalThis.fetch = originalFetch;
    captured = [];
  });

  function stubFetch(...responses: Response[]): void {
    originalFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
      captured.push(init ?? {});
      const response = responses.shift() ?? jsonResponse(HEALTH_PAYLOAD);
      return Promise.resolve(response);
    }) as unknown as typeof fetch;
  }

  function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    });
  }

  it("returns the typed body when the response matches the schema", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    const result = await requestParsed(
      "/api/health",
      auth,
      healthSchema,
      "Loading the health check",
    );

    expect(result.status).toBe("ok");
    expect((captured[0]?.headers as Headers).get("authorization")).toBe(
      "Bearer test-token",
    );
  });

  it("throws a validation error with the label and the schema cause", async () => {
    stubFetch(jsonResponse({ ...HEALTH_PAYLOAD, status: "down" }));
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    let caught: unknown;
    try {
      await requestParsed(
        "/api/health",
        auth,
        healthSchema,
        "Loading the health check",
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe("ResponseValidationError");
    expect((caught as Error).message).toBe(
      "Loading the health check returned an unexpected response",
    );
    expect((caught as Error).cause).toBeDefined();
  });

  it("passes the request init through to the fetch", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    await requestParsed(
      "/api/health",
      auth,
      healthSchema,
      "Saving the health check",
      { method: "POST" },
    );

    expect(captured[0]?.method).toBe("POST");
  });

  it("serialises a json option and keeps caller headers and signal", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));
    const controller = new AbortController();

    await requestParsed(
      "/api/health",
      auth,
      healthSchema,
      "Saving the health check",
      {
        method: "POST",
        json: { status: "ok" },
        headers: { "x-trace": "abc" },
        signal: controller.signal,
      },
    );

    const headers = captured[0]?.headers as Headers;
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-trace")).toBe("abc");
    expect(headers.get("authorization")).toBe("Bearer test-token");
    expect(captured[0]?.body).toBe(JSON.stringify({ status: "ok" }));
    expect(captured[0]?.signal).toBe(controller.signal);
    expect(captured[0]).not.toHaveProperty("json");
  });

  it("sends a formData body without forcing a JSON content type", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));
    const form = new FormData();
    form.append("files", new File(["fit"], "old-ride.fit"));

    await requestParsed(
      "/api/coaching/activities/upload",
      auth,
      healthSchema,
      "Uploading FIT files",
      { method: "POST", formData: form },
    );

    const headers = captured[0]?.headers as Headers;
    expect(headers.get("content-type")).toBeNull();
    expect(headers.get("authorization")).toBe("Bearer test-token");
    expect(captured[0]?.body).toBe(form);
    expect(captured[0]).not.toHaveProperty("formData");
  });

  it("passes the abort signal through to fetch", async () => {
    stubFetch();
    const auth = fakeAuth(() => Promise.resolve("test-token"));
    const controller = new AbortController();

    await requestParsed(
      "/api/health",
      auth,
      healthSchema,
      "Loading the health check",
      { signal: controller.signal },
    );

    expect(captured[0]?.signal).toBe(controller.signal);
  });
});

describe("fetchFileAuthed", () => {
  let originalFetch: typeof fetch;
  let captured: RequestInit[] = [];

  afterEach(() => {
    globalThis.fetch = originalFetch;
    captured = [];
  });

  function stubFetch(...responses: Response[]): void {
    originalFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
      captured.push(init ?? {});
      const response = responses.shift() ?? new Response("zwo");
      return Promise.resolve(response);
    }) as unknown as typeof fetch;
  }

  it("returns the file and the server's filename", async () => {
    stubFetch(
      new Response("<workout_file/>", {
        headers: {
          "content-type": "application/xml",
          "content-disposition":
            'attachment; filename="2026-10-21-sweet-spot.zwo"',
        },
      }),
    );
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    const result = await fetchFileAuthed(
      "/api/coaching/plan/workouts/2026-10-21",
      auth,
    );

    expect(result.filename).toBe("2026-10-21-sweet-spot.zwo");
    expect(await result.blob.text()).toBe("<workout_file/>");
    expect((captured[0]?.headers as Headers).get("authorization")).toBe(
      "Bearer test-token",
    );
    expect((captured[0]?.headers as Headers).get(API_VERSION_HEADER)).toBe(
      String(API_CONTRACT_VERSION),
    );
  });

  it("reads a UTF-8 filename and returns null when none is supplied", async () => {
    stubFetch(
      new Response("zwo", {
        headers: {
          "content-disposition":
            "attachment; filename*=UTF-8''2026-10-21-%C3%B8kt.zwo",
        },
      }),
      new Response("zwo"),
    );
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    const named = await fetchFileAuthed("/api/file", auth);
    const unnamed = await fetchFileAuthed("/api/file", auth);

    expect(named.filename).toBe("2026-10-21-økt.zwo");
    expect(unnamed.filename).toBeNull();
  });

  it("renews the token once and retries a 401", async () => {
    stubFetch(
      new Response("Unauthorized", { status: 401 }),
      new Response("zwo", { headers: { "content-type": "application/xml" } }),
    );
    const calls: Array<{ forceRefresh?: boolean } | undefined> = [];
    const auth = fakeAuth((options) => {
      calls.push(options);
      return Promise.resolve(
        options?.forceRefresh ? "fresh-token" : "stale-token",
      );
    });

    const result = await fetchFileAuthed("/api/file", auth);

    expect(await result.blob.text()).toBe("zwo");
    expect(calls).toEqual([undefined, { forceRefresh: true }]);
    expect((captured[1]?.headers as Headers).get("authorization")).toBe(
      "Bearer fresh-token",
    );
  });

  it("surfaces non-401 failures as ApiError with the server detail", async () => {
    stubFetch(new Response("No workout", { status: 404 }));
    const auth = fakeAuth(() => Promise.resolve("test-token"));

    let caught: unknown;
    try {
      await fetchFileAuthed("/api/file", auth);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(404);
    expect((caught as Error).message).toContain("No workout");
  });
});
