import { UpstreamError } from "../../http/errors.js";

/** The stored LLM key could not be decrypted. */
export class LlmCredentialsError extends UpstreamError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LlmCredentialsError";
  }
}
