/**
 * Infrastructure a roll back cannot put back. Rolling back redeploys older code (and, where the pipeline
 * applies it, older infrastructure config), but anything the release DESTROYED comes back new and empty:
 * a Terraform database, bucket or volume removed from config is deleted on apply, a Kubernetes
 * PersistentVolumeClaim or Namespace removed from the manifests takes its data (or everything inside it)
 * with it, and a removed CustomResourceDefinition deletes every object of that kind.
 *
 * This reads the removed and added lines of Terraform (.tf) and Kubernetes YAML in a diff. It only reports
 * what the text shows; it never runs `terraform plan` and cannot see attribute changes that force a
 * replacement, so it never says the infrastructure is unaffected. Templated YAML (Helm, `{{ }}`) and files
 * GitHub left out are "not checked". Pure: no I/O.
 */

export interface InfraOp {
  line: number;
  kind: "destroys" | "unknown";
  statement: string;
  object: string;
  why: string;
  saferWay: string | null;
}

export interface InfraRead {
  tool: "Terraform" | "Kubernetes";
  state: "read" | "not_checked";
  note: string | null;
  ops: InfraOp[];
}

/** Terraform types that hold data a fresh resource will not have. Matched by prefix after the provider. */
const STATEFUL_TF = [
  /^aws_(db_instance|rds_cluster|rds_cluster_instance|dynamodb_table|s3_bucket|ebs_volume|efs_file_system|elasticache_(cluster|replication_group)|redshift_cluster|docdb_cluster|neptune_cluster|opensearch_domain|elasticsearch_domain|msk_cluster|kinesis_stream|sqs_queue|kms_key|secretsmanager_secret|backup_vault|fsx_\w+|memorydb_cluster|timestreamwrite_table|qldb_ledger|keyspaces_table)$/,
  /^google_(sql_database_instance|sql_database|storage_bucket|bigquery_(dataset|table)|spanner_(instance|database)|bigtable_(instance|table)|firestore_database|redis_instance|filestore_instance|compute_disk|kms_crypto_key|secret_manager_secret|pubsub_topic|alloydb_cluster)$/,
  /^azurerm_(\w*sql\w*|\w*postgresql\w*|\w*mysql\w*|cosmosdb_\w+|storage_account|storage_container|managed_disk|redis_cache|key_vault|key_vault_key|key_vault_secret|servicebus_namespace|eventhub_namespace|data_lake_\w+)$/,
  /^(kubernetes_persistent_volume(_claim)?(_v1)?|kubernetes_namespace(_v1)?|helm_release|neon_(project|branch|database)|mongodbatlas_(cluster|advanced_cluster)|digitalocean_(database_cluster|volume|spaces_bucket)|cloudflare_r2_bucket|vercel_project)$/,
];

const STATEFUL_K8S: Record<string, string> = {
  PersistentVolumeClaim: "its volume and the data on it can be deleted with it (depending on the storage class's reclaim policy)",
  PersistentVolume: "the volume and its data can be deleted (depending on its reclaim policy)",
  Namespace: "deleting a namespace deletes everything in it",
  CustomResourceDefinition: "deleting a CRD deletes every object of that kind in the cluster",
  StatefulSet: "its pods go, and their volumes are kept or deleted by its retention policy",
  Secret: "a recreated Secret holds only what the older manifest says, not values set in the cluster since",
};

export function isTerraformPath(path: string): boolean {
  return /\.tf$/i.test(path);
}

export function isKubernetesPath(path: string): boolean {
  const p = path.toLowerCase();
  if (!/\.(ya?ml)$/.test(p)) return false;
  if (/(^|\/)(\.github|\.gitlab|\.circleci|__tests__|tests?|fixtures?)\//.test(p)) return false;
  return !/(^|\/)(docker-compose[^/]*|\.pre-commit-config|mkdocs|openapi[^/]*|swagger[^/]*|pnpm-lock|action)\.ya?ml$/.test(p);
}

/** Splits a unified diff into removed and added text, keeping the patch line each came from. */
export function diffSides(patch: string): { removed: Array<{ text: string; line: number }>; added: Array<{ text: string; line: number }> } {
  const removed: Array<{ text: string; line: number }> = []; const added: Array<{ text: string; line: number }> = [];
  let oldLine = 0; let newLine = 0;
  for (const raw of patch.split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
    if (h) { oldLine = Number(h[1]); newLine = Number(h[2]); continue; }
    if (raw.startsWith("-")) { removed.push({ text: raw.slice(1), line: oldLine }); oldLine += 1; }
    else if (raw.startsWith("+")) { added.push({ text: raw.slice(1), line: newLine }); newLine += 1; }
    else if (!raw.startsWith("\\")) { oldLine += 1; newLine += 1; }
  }
  return { removed, added };
}

const TF_RESOURCE = /^\s*resource\s+"([A-Za-z0-9_]+)"\s+"([A-Za-z0-9_-]+)"/;
const TF_MOVED_FROM = /^\s*from\s*=\s*([A-Za-z0-9_]+\.[A-Za-z0-9_-]+)/;

export function isStatefulTerraformType(type: string): boolean {
  return STATEFUL_TF.some((re) => re.test(type));
}

/** Reads a Terraform diff for stateful resources the release removes from config (destroyed on apply). */
export function readTerraformChange(patch: string): InfraRead {
  const { removed, added } = diffSides(patch);
  const addedAddrs = new Set<string>(); const movedFrom = new Set<string>(); const addedTypes = new Map<string, string>();
  for (const a of added) {
    const m = TF_RESOURCE.exec(a.text);
    if (m) { addedAddrs.add(`${m[1]}.${m[2]}`); addedTypes.set(m[1], `${m[1]}.${m[2]}`); }
    const mv = TF_MOVED_FROM.exec(a.text);
    if (mv) movedFrom.add(mv[1]);
  }
  const removedText = removed.map((r) => r.text).join("\n");
  const ops: InfraOp[] = [];
  for (const r of removed) {
    const m = TF_RESOURCE.exec(r.text);
    if (!m) continue;
    const [type, name] = [m[1], m[2]]; const addr = `${type}.${name}`;
    if (addedAddrs.has(addr) || movedFrom.has(addr) || !isStatefulTerraformType(type)) continue;
    const renamedTo = addedTypes.get(type);
    const why = renamedTo
      ? `Terraform will destroy ${addr} and create ${renamedTo} in its place, because the name changed without a moved block. The data in ${addr} does not move, and rolling back re-creates ${addr} empty.`
      : `Terraform will destroy ${addr} when this is applied, with the data in it. Rolling back re-creates it empty; nothing restores the data except a backup.`;
    ops.push({ line: r.line, kind: "destroys", statement: r.text.trim().replace(/\s*\{\s*$/, ""), object: addr, why, saferWay: renamedTo ? `Add a moved block (from = ${addr}, to = ${renamedTo}) so Terraform renames it instead of replacing it.` : "Take a snapshot first, or set lifecycle { prevent_destroy = true } and remove the resource with `terraform state rm` once its data is moved." });
  }
  if (/prevent_destroy\s*=\s*true/.test(removedText) && !added.some((a) => /prevent_destroy\s*=\s*true/.test(a.text))) {
    const line = removed.find((r) => /prevent_destroy\s*=\s*true/.test(r.text))?.line ?? 1;
    ops.push({ line, kind: "unknown", statement: "prevent_destroy = true removed", object: "lifecycle", why: "A prevent_destroy guard was taken off, so a later apply can destroy that resource and its data without Terraform stopping it.", saferWay: null });
  }
  return { tool: "Terraform", state: "read", note: "Read from the Terraform text only: V19 does not run a plan, so attribute changes that force a replacement are not seen.", ops };
}

interface K8sDoc { kind: string; name: string; line: number }

function k8sDocs(lines: Array<{ text: string; line: number }>): K8sDoc[] {
  const out: K8sDoc[] = []; let cur: { kind?: string; name?: string; line: number } = { line: lines[0]?.line ?? 1 };
  const flush = () => { if (cur.kind && cur.name) out.push({ kind: cur.kind, name: cur.name, line: cur.line }); };
  for (const l of lines) {
    if (/^---\s*$/.test(l.text)) { flush(); cur = { line: l.line }; continue; }
    const k = /^kind:\s*["']?([A-Za-z]+)["']?\s*$/.exec(l.text);
    if (k) { cur.kind = k[1]; cur.line = l.line; continue; }
    const n = /^\s{2}name:\s*["']?([A-Za-z0-9._-]+)["']?\s*$/.exec(l.text);
    if (n && !cur.name) cur.name = n[1];
  }
  flush();
  return out;
}

/** Reads a Kubernetes manifest diff for stateful objects the release deletes. */
export function readKubernetesChange(patch: string, fileRemoved: boolean): InfraRead {
  const { removed, added } = diffSides(patch);
  if ([...removed, ...added].some((l) => /\{\{.*\}\}/.test(l.text))) {
    return { tool: "Kubernetes", state: "not_checked", note: "A templated manifest (Helm or similar). V19 can't tell what it renders to, so it did not check what a roll back leaves behind.", ops: [] };
  }
  const keep = new Set(k8sDocs(added).map((d) => `${d.kind}/${d.name}`));
  const ops: InfraOp[] = [];
  for (const d of k8sDocs(removed)) {
    const effect = STATEFUL_K8S[d.kind];
    if (!effect || keep.has(`${d.kind}/${d.name}`)) continue;
    if (d.kind === "Secret") continue; // only matters on restore, reported by V19 Secrets
    ops.push({ line: d.line, kind: "destroys", statement: `${d.kind} ${d.name} removed`, object: `${d.kind}/${d.name}`, why: `This removes ${d.kind} ${d.name}${fileRemoved ? " (its file is deleted)" : ""}; if your deploy prunes removed objects, ${effect}. Rolling back re-creates it empty.`, saferWay: d.kind === "PersistentVolumeClaim" || d.kind === "PersistentVolume" ? "Set the volume's reclaim policy to Retain, or snapshot it, before removing it." : null });
  }
  return { tool: "Kubernetes", state: "read", note: "Read from the manifest text only. Whether removed objects are deleted depends on how you deploy (pruning, Argo CD or Flux sync options).", ops };
}

/** True when a YAML diff looks like a Kubernetes manifest. */
export function looksLikeKubernetes(patch: string): boolean {
  return /^[-+ ]apiVersion:\s*\S+/m.test(patch) && /^[-+ ]kind:\s*[A-Za-z]+/m.test(patch);
}
