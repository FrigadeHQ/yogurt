import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StdioClientTransport,
  type StdioServerParameters,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { refusal, states, YogurtError } from "./errors";

export const helperPath =
  "/Applications/Yogurt.app/Contents/Resources/bin/yogurt-mcp";
export type Call = (
  name: string,
  args?: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<string>;

/** key: the key of the app added for Raycast in Yogurt (Settings › Connections), for tests; the extension's preference otherwise */
type Options = {
  server: StdioServerParameters;
  timeout?: number;
  key?: string;
};

/** The key out of what was pasted: the key alone, or the whole setup Yogurt copies for other apps. Not a key: as it is, for the helper to say so. */
export function keyFrom(pasted: string | undefined): string | undefined {
  const text = pasted?.trim();
  if (!text) return undefined;
  return text.match(/yog_[A-Za-z0-9_-]{16,}/)?.[0] ?? text;
}

// Raycast hands out its own API only inside Raycast, so it is read when there is no test double
async function preferredKey(): Promise<string | undefined> {
  try {
    return (await import("./preferences")).yogurtKey();
  } catch {
    return undefined;
  }
}

// Each operation owns its helper so navigation, errors, and timeouts cannot leave a relay behind.
export function createCaller(options?: Options): Call {
  return async (name, args = {}, signal) => {
    if (!options) {
      if (process.env.NODE_ENV === "test")
        throw new Error("Tests must provide a stub MCP server.");
      try {
        await access(helperPath, constants.X_OK);
      } catch {
        throw new YogurtError(states.missing);
      }
    }
    signal?.throwIfAborted();
    const server = options?.server ?? { command: helperPath };
    const key = keyFrom(options ? options.key : await preferredKey());
    const transport = new StdioClientTransport({
      ...server,
      env: {
        ...server.env,
        ...(key ? { YOGURT_MCP_TOKEN: key } : {}),
        YOGURT_MCP_NO_LAUNCH: "1",
      },
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4096);
    });
    const client = new Client({ name: "yogurt-raycast", version: "1.0.0" });
    try {
      await client.connect(transport, {
        timeout: options?.timeout ?? 10000,
        signal,
      });
      const result = await client.callTool(
        { name, arguments: args },
        undefined,
        {
          timeout: options?.timeout ?? (name === "ask" ? 180000 : 20000),
          signal,
        },
      );
      if (
        !Array.isArray(result.content) ||
        result.content.some(
          (part) => part.type !== "text" || typeof part.text !== "string",
        )
      ) {
        throw new YogurtError(states.invalid);
      }
      const text = result.content.map((part) => part.text).join("\n");
      if (result.isError) throw refusal(text);
      return text;
    } catch (error) {
      if (error instanceof YogurtError || signal?.aborted) throw error;
      if (/isn't a Yogurt key/i.test(stderr))
        throw new YogurtError(states.badKey);
      if (/isn't running|is closed/i.test(stderr))
        throw new YogurtError(states.closed);
      if (error instanceof Error && /timed out|timeout/i.test(error.message))
        throw new YogurtError(states.timeout);
      throw new YogurtError(states.connection);
    } finally {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    }
  };
}

export const callYogurt = createCaller();
