// Builds the deploys the Windows runner test runs, through V19's own kernels (parseDeployProcess, deployPipeline),
// so the runner receives exactly what V19 would hand it. Writes jobs.json for mock-v19.mjs.
//   node --experimental-strip-types --import ./alias-loader.mjs build-jobs.mjs <out.json>
import { writeFileSync } from "node:fs";
import { deployPipeline, parseDeployProcess } from "../../../lib/runnerDeploy/runnerDeployKernel.ts";

const SECRET = ["DEPLOY_TOKEN", "s3cr3t-deploy-value-7781"];
const build = {
  name: "Build",
  run: [
    "New-Item -ItemType Directory publish\\svc -Force | Out-Null",
    "& \"$env:WINDIR\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe\" /nologo /out:publish\\svc\\V19TestService.exe /r:System.ServiceProcess.dll TestService.cs",
    "if ($LASTEXITCODE) { throw 'csc failed' }",
    "Copy-Item site publish\\site -Recurse",
    "Set-Content publish\\site\\release.txt $env:V19_EXECUTION",
    "Write-Output \"built for $env:V19_ENVIRONMENT with token $env:DEPLOY_TOKEN\"",
  ].join("\n"),
};
const pool = { name: "App pool", kind: "iis_app_pool", with: { name: "v19-test", runtime: "none" } };
const site = (check) => ({ name: "Site", kind: "iis_site", with: { site: "v19-test", source: "publish/site", appPool: "v19-test", bindings: [{ protocol: "http", port: 8080 }], keepReleases: 2, check } });
const service = (args) => ({ name: "Service", kind: "windows_service", with: { name: "V19TestService", displayName: "V19 Test Service", source: "publish/svc", executable: "V19TestService.exe", arguments: args, account: "LocalService", startTimeoutSeconds: 30, keepReleases: 2 } });
const verify = {
  name: "Verify",
  run: [
    "$site = (Invoke-WebRequest http://localhost:8080/release.txt -UseBasicParsing).Content.Trim()",
    "if ($site -ne $env:V19_EXECUTION) { throw \"the site serves $site\" }",
    "$svc = (Invoke-WebRequest http://localhost:9090/ -UseBasicParsing).Content",
    "if (-not $svc.Contains($env:V19_EXECUTION)) { throw \"the service says $svc\" }",
    "Write-Output '##v19[set-output name=verified]yes'",
  ].join("\n"),
};
const check = { name: "Health", kind: "http_check", with: { url: "http://localhost:8080/health.txt", contains: "ok", timeoutSeconds: 30 } };

const deploy = (jobId, executionId, process, expect, extra = {}) => {
  const parsed = parseDeployProcess(JSON.stringify(process));
  if (!parsed.ok) throw new Error(`${jobId}: ${parsed.error}`);
  const { pipeline } = deployPipeline(parsed.pipeline, [["APP_MODE", "test"]], { environmentSlug: "production", commitSha: "c".repeat(40), executionId, repositoryFullName: "acme/shop" });
  return { jobId, commitSha: "c".repeat(40), repository: "acme/shop", pipeline, secrets: [SECRET], expect, ...extra };
};

const windows = (steps, more = {}) => ({ os: "windows", secrets: ["deploy-token"], timeoutMinutes: 20, steps, ...more });
const jobs = [
  deploy("dpl_first00001", "exfirst", windows([build, pool, site({ path: "/health.txt", contains: "ok" }), service("--port 9090"), verify, check]), { status: "succeeded", outputs: ["site_release", "service_release", "verified"] }),
  deploy("dpl_second0001", "exsecond", windows([build, pool, site({ path: "/health.txt", contains: "ok" }), service("--port 9090"), verify, check]), { status: "succeeded", outputs: ["site_release", "service_release", "verified"] }),
  deploy("dpl_badsite001", "exbadsite", windows([build, site({ path: "/missing.txt", timeoutSeconds: 5 })]), { status: "failed", failedStep: 1, log: "back on the release before" }),
  deploy("dpl_badsvc0001", "exbadsvc", windows([build, service("--port 9090 --crash")]), { status: "failed", failedStep: 1, log: "back on the release before" }),
  deploy("dpl_cancel0001", "excancel", windows([{ name: "Wait", run: "Start-Sleep -Seconds 120" }]), { status: "cancelled", withinSeconds: 60 }, { cancel: true }),
  deploy("dpl_timeout001", "extimeout", windows([{ name: "Too slow", run: "Start-Sleep -Seconds 150", timeoutMinutes: 1 }]), { status: "timed_out", withinSeconds: 120 }),
  { jobId: "dpl_linux00001", commitSha: "c".repeat(40), repository: "acme/shop", pipeline: { image: "node:24-bookworm", timeoutMinutes: 5, env: {}, packages: [], steps: [{ name: "Shell", run: "echo hi", timeoutMinutes: 5 }] }, secrets: [], expect: { status: "failed", reason: "pipeline_refused_by_runner" } },
];
writeFileSync(process.argv[2] ?? "jobs.json", JSON.stringify(jobs, null, 2));
console.log(`${jobs.length} deploys written`);
