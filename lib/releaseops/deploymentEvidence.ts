/** Current receipts contain workflow observations, not immutable artifact or
 * application-health attestations. A filename is not a verified protocol. */
export function deploymentEvidence(requestedOperation?: "service_restart" | "image_deploy" | "workflow_deploy", artifactDigest?: string | null) {
  return {
    operation: "unknown" as const,
    ...(requestedOperation ? { requestedOperation } : {}),
    ...((requestedOperation === "image_deploy" || requestedOperation === "workflow_deploy") && artifactDigest ? { requestedArtifactDigest: artifactDigest } : {}),
    statusScope: "github_workflow" as const,
    sourceArtifactVerified: false as const,
    applicationHealthVerified: false as const,
    rollbackImageVerified: false as const,
  };
}
