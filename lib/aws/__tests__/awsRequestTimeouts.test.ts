import { describe, it, expect } from "vitest";
import { S3Client } from "@aws-sdk/client-s3";
import { AWS_REQUEST_TIMEOUTS, AWS_CONNECTION_TIMEOUT_MS, AWS_IDLE_TIMEOUT_MS } from "../awsRequestTimeouts";

async function handlerConfig(client: S3Client) {
  const h = client.config.requestHandler as unknown as { configProvider?: Promise<Record<string, unknown>>; config?: Record<string, unknown> };
  return (await h.configProvider) ?? h.config ?? {};
}

describe("AWS request time limits", () => {
  it("the SDK default sets no limits, which is why jobs spread these in", async () => {
    const plain = await handlerConfig(new S3Client({ region: "us-east-2", credentials: { accessKeyId: "a", secretAccessKey: "b" } }));
    expect(plain.connectionTimeout).toBeUndefined();
    expect(plain.requestTimeout).toBeUndefined();
  });

  it("a client built with them gets a connection and idle-socket limit", async () => {
    const cfg = await handlerConfig(new S3Client({ region: "us-east-2", credentials: { accessKeyId: "a", secretAccessKey: "b" }, ...AWS_REQUEST_TIMEOUTS }));
    expect(cfg.connectionTimeout).toBe(AWS_CONNECTION_TIMEOUT_MS);
    expect(cfg.requestTimeout).toBe(AWS_IDLE_TIMEOUT_MS);
  });
});
