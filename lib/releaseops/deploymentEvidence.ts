/** Runner deploys are observed through the V19 Runner's step reports; nothing is pinned beyond the exact commit.
 * Hosted deploys are observed through the hosting server's agent report, not a workflow run.
 * Current receipts contain workflow observations, not immutable artifact or
 * application-health attestations. A filename is not a verified protocol. */
/** `artifactSigned`: V19 itself verified a Sigstore signature for the requested digest, bound to this
 * commit, before dispatch. That is evidence about the build, not about what the workflow then ran. */
export function deploymentEvidence(requestedOperation?: "service_restart" | "image_deploy" | "workflow_deploy" | "hosted_deploy" | "runner_deploy", artifactDigest?: string | null, artifactSigned?: boolean) {
  return {
    operation: "unknown" as const,
    ...(requestedOperation ? { requestedOperation } : {}),
    ...((requestedOperation === "image_deploy" || requestedOperation === "workflow_deploy" || requestedOperation === "hosted_deploy") && artifactDigest ? { requestedArtifactDigest: artifactDigest } : {}),
    ...((requestedOperation === "image_deploy" || requestedOperation === "workflow_deploy" || requestedOperation === "hosted_deploy") && artifactDigest && artifactSigned ? { requestedArtifactSignatureVerified: true as const } : {}),
    statusScope: requestedOperation === "hosted_deploy" ? "hosting_agent" as const : requestedOperation === "runner_deploy" ? "v19_runner" as const : "github_workflow" as const,
    sourceArtifactVerified: false as const,
    applicationHealthVerified: false as const,
    rollbackImageVerified: false as const,
  };
}
