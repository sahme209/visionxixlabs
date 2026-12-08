import "server-only";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AWS_REQUEST_TIMEOUTS } from "@/lib/aws/awsRequestTimeouts";

/**
 * V19's own write-once bucket for the sealed 7-year archive. Configured only by environment
 * variables; with any of them missing nothing is archived and the run reports "not_configured".
 *
 *   V19_ARCHIVE_AWS_REGION              e.g. us-east-2
 *   V19_ARCHIVE_AWS_BUCKET              created with Object Lock enabled (versioning on)
 *   V19_ARCHIVE_AWS_ACCESS_KEY_ID       an IAM user limited to s3:PutObject, s3:PutObjectRetention
 *   V19_ARCHIVE_AWS_SECRET_ACCESS_KEY   and s3:GetObject on that one bucket (no delete, no bypass)
 *
 * Every object is written in COMPLIANCE mode: nobody, V19's root account included, can shorten
 * the lock or delete the object before its date.
 */
export interface ArchiveAwsConfig { region: string; bucket: string; accessKeyId: string; secretAccessKey: string }

export function archiveAwsConfig(env: Record<string, string | undefined> = process.env): ArchiveAwsConfig | null {
  const region = env.V19_ARCHIVE_AWS_REGION?.trim(), bucket = env.V19_ARCHIVE_AWS_BUCKET?.trim();
  const accessKeyId = env.V19_ARCHIVE_AWS_ACCESS_KEY_ID?.trim(), secretAccessKey = env.V19_ARCHIVE_AWS_SECRET_ACCESS_KEY?.trim();
  if (!region || !bucket || !accessKeyId || !secretAccessKey) return null;
  if (!/^[a-z]{2}-[a-z]+-\d$/.test(region) || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) return null;
  return { region, bucket, accessKeyId, secretAccessKey };
}

export interface ArchiveStore {
  put(input: { key: string; body: string; retainUntil: Date }): Promise<{ versionId: string | null; sizeBytes: number }>;
  downloadUrl(key: string, versionId: string | null, fileName: string): Promise<string>;
}

export function awsArchiveStore(config: ArchiveAwsConfig): ArchiveStore {
  const client = new S3Client({ region: config.region, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }, maxAttempts: 2, followRegionRedirects: false, ...AWS_REQUEST_TIMEOUTS });
  return {
    async put({ key, body, retainUntil }) {
      const gz = gzipSync(Buffer.from(body, "utf8"));
      const out = await client.send(new PutObjectCommand({
        Bucket: config.bucket, Key: key, Body: gz, ContentType: "application/json", ContentEncoding: "gzip",
        ChecksumSHA256: createHash("sha256").update(gz).digest("base64"),
        ObjectLockMode: "COMPLIANCE", ObjectLockRetainUntilDate: retainUntil,
        // Never overwrite: a window is archived once.
        IfNoneMatch: "*",
      }));
      return { versionId: out.VersionId ?? null, sizeBytes: gz.length };
    },
    async downloadUrl(key, versionId, fileName) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: config.bucket, Key: key, VersionId: versionId ?? undefined, ResponseContentDisposition: `attachment; filename="${fileName}"` }), { expiresIn: 300 });
    },
  };
}
