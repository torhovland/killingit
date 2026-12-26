import { z } from "zod";
import { UpstreamError } from "../http/errors.js";
import { GARMIN_OAUTH_ENDPOINTS, type GarminOAuthConfig } from "./config.js";

/** A Garmin OAuth failure the route reports as an upstream failure. */
class GarminOAuthError extends UpstreamError {
  constructor(message: string, options?: { status?: number; cause?: unknown }) {
    super(message, { status: options?.status ?? 502, cause: options?.cause });
    this.name = "GarminOAuthError";
  }
}

/** Tokens returned by Garmin's token endpoint. */
export interface GarminTokens {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date | null;
}

const garminTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().finite().positive(),
  refresh_token_expires_in: z.number().finite().positive().optional(),
  token_type: z.string().optional(),
  scope: z.string().optional(),
  jti: z.string().optional(),
});

const garminUserIdResponseSchema = z.object({
  userId: z.string().trim().min(1),
});

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface GarminOAuthClientOptions {
  fetchFn?: FetchLike;
  now?: () => Date;
  endpoints?: {
    authorizeUrl: string;
    tokenUrl: string;
    apiBaseUrl: string;
  };
}

/**
 * Server-side Garmin Connect Developer Program OAuth 2.0 (PKCE) client.
 * Token exchange and refresh run here, never in the browser; the client secret
 * stays on the server.
 */
export class GarminOAuthClient {
  private readonly config: GarminOAuthConfig;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;
  private readonly endpoints: {
    authorizeUrl: string;
    tokenUrl: string;
    apiBaseUrl: string;
  };

  constructor(
    config: GarminOAuthConfig,
    options: GarminOAuthClientOptions = {},
  ) {
    this.config = config;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => new Date());
    this.endpoints = options.endpoints ?? GARMIN_OAUTH_ENDPOINTS;
  }

  /** Builds the Garmin consent URL for one PKCE challenge and state. */
  authorizationUrl(state: string, codeChallenge: string): string {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      redirect_uri: this.config.redirectUri,
      state,
    });
    return `${this.endpoints.authorizeUrl}?${params.toString()}`;
  }

  async exchangeAuthorizationCode(
    code: string,
    codeVerifier: string,
  ): Promise<GarminTokens> {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
      redirect_uri: this.config.redirectUri,
    });
    const response = await this.tokenRequest(body);
    return tokensFromResponse(response, this.now());
  }

  async refreshTokens(refreshToken: string): Promise<GarminTokens> {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    const response = await this.tokenRequest(body);
    return tokensFromResponse(response, this.now());
  }

  async getUserId(accessToken: string): Promise<string> {
    const response = await this.apiRequest(
      "/user/id",
      { method: "GET" },
      accessToken,
    );
    const parsed = garminUserIdResponseSchema.safeParse(
      await readJson(response, "Garmin returned a malformed user id"),
    );
    if (!parsed.success) {
      throw new GarminOAuthError("Garmin returned a malformed user id", {
        cause: parsed.error,
      });
    }
    return parsed.data.userId;
  }

  async deleteRegistration(accessToken: string): Promise<void> {
    const response = await this.apiRequest(
      "/user/registration",
      { method: "DELETE" },
      accessToken,
    );
    if (!response.ok && response.status !== 404) {
      throw new GarminOAuthError(
        `Garmin token removal returned ${response.status}`,
      );
    }
  }

  private basicAuthorization(): string {
    const raw = `${this.config.clientId}:${this.config.clientSecret}`;
    return `Basic ${Buffer.from(raw, "utf8").toString("base64")}`;
  }

  private async tokenRequest(body: URLSearchParams): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchFn(this.endpoints.tokenUrl, {
        method: "POST",
        headers: {
          authorization: this.basicAuthorization(),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (cause) {
      throw new GarminOAuthError(
        "Could not reach Garmin to exchange the token",
        {
          status: 503,
          cause,
        },
      );
    }
    if (!response.ok) {
      throw new GarminOAuthError(
        `Garmin token endpoint returned ${response.status}`,
      );
    }
    return readJson(response, "Garmin returned a malformed token response");
  }

  private async apiRequest(
    path: string,
    init: RequestInit,
    accessToken: string,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.endpoints.apiBaseUrl}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (cause) {
      throw new GarminOAuthError("Could not reach Garmin", {
        status: 503,
        cause,
      });
    }
    return response;
  }
}

async function readJson(
  response: Response,
  malformedMessage: string,
): Promise<unknown> {
  try {
    return await response.json();
  } catch (cause) {
    throw new GarminOAuthError(malformedMessage, { cause });
  }
}

function tokensFromResponse(raw: unknown, now: Date): GarminTokens {
  const parsed = garminTokenResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new GarminOAuthError("Garmin returned a malformed token response", {
      cause: parsed.error,
    });
  }
  const response = parsed.data;
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    accessTokenExpiresAt: new Date(now.getTime() + response.expires_in * 1000),
    refreshTokenExpiresAt:
      response.refresh_token_expires_in === undefined
        ? null
        : new Date(now.getTime() + response.refresh_token_expires_in * 1000),
  };
}

/** A URL-safe random string with at least 256 bits of entropy. */
export function randomUrlSafeString(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return base64UrlEncode(data);
}

/** Generates the PKCE code verifier and its S256 challenge. */
export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
}> {
  const codeVerifier = randomUrlSafeString(32);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier),
  );
  return {
    codeVerifier,
    codeChallenge: base64UrlEncode(new Uint8Array(digest)),
  };
}

/** Hex SHA-256 of the OAuth state, so the database stores no raw state. */
export async function hashOAuthState(state: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(state),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function base64UrlEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}
