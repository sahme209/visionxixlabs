import { describe, expect, it } from "vitest";
import { announcedPort, explainFailure } from "@/lib/hosting/hostingFailure";

const base = { port: 8080, healthPath: "/healthz", buildMode: "auto" };

describe("explainFailure: build", () => {
  it("names a missing npm script and points at the build command", () => {
    const e = explainFailure({ ...base, reason: 'build failed (a step exited with code 1): npm error Missing script: "build"', lines: ["Step 9/14 : RUN npm run build", " ---> Running in 1a2b", 'npm error Missing script: "build"', "npm error", "npm error To see a list of scripts, run:"] })!;
    expect(e.cause).toBe("missing_script");
    expect(e.title).toBe('package.json has no "build" script');
    expect(e.fix).toEqual({ action: "settings", field: "build", label: "Set the build command" });
    expect(e.evidence).toBe('npm error Missing script: "build"');
  });

  it("names a dependency the code imports but never installed", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): Build failed because of webpack errors", lines: ["Failed to compile.", "./app/page.tsx", "Module not found: Can't resolve 'zod'", "> Build failed because of webpack errors"] })!;
    expect(e.cause).toBe("module_not_found");
    expect(e.title).toBe('The code imports "zod", which isn\'t installed');
    expect(e.fix).toBeNull();
  });

  it("tells a missing local file apart from a missing package", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): x", lines: ["Module not found: Can't resolve './Header'"] })!;
    expect(e.title).toContain("isn't in the repository");
    expect(e.detail).toContain("upper and lower case");
  });

  it("names a lockfile out of sync", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): npm error", lines: ["npm error `npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync. Please update your lock file with `npm install` before continuing."] })!;
    expect(e.cause).toBe("lockfile_out_of_sync");
  });

  it("quotes the type error, not npm's bookkeeping", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): npm error command sh -c next build", lines: ["Failed to compile.", "./app/page.tsx:12:7", "Type error: Type 'string' is not assignable to type 'number'.", "npm error code 1", "npm error path /app", "npm error command failed", "npm error command sh -c next build"] })!;
    expect(e.cause).toBe("compile_error");
    expect(e.evidence).toBe("Type error: Type 'string' is not assignable to type 'number'.");
  });

  it("calls a build killed for memory a server problem and offers another try", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 137): Killed", lines: ["FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory"] })!;
    expect(e.cause).toBe("out_of_memory");
    expect(e.stage).toBe("build");
    expect(e.fix?.action).toBe("deploy_again");
  });

  it("offers another try when the registry didn't answer", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): npm error network request failed", lines: ["npm error code ETIMEDOUT", "npm error network request to https://registry.npmjs.org/next failed"] })!;
    expect(e.cause).toBe("registry_unreachable");
    expect(e.fix).toEqual({ action: "deploy_again", label: "Deploy again" });
  });

  it("names an untrusted registry certificate and quotes npm's reason, not its log-file line", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): npm error A complete log of this run can be found in: /root/.npm/_logs/x-debug-0.log", lines: ["Step 12/17 : RUN [\"sh\", \"-c\", \"npx next build\"]", "npm error code SELF_SIGNED_CERT_IN_CHAIN", "npm error errno SELF_SIGNED_CERT_IN_CHAIN", "npm error request to https://registry.npmjs.org/next failed, reason: self-signed certificate in certificate chain", "npm error A complete log of this run can be found in: /root/.npm/_logs/x-debug-0.log", "ERROR: The command 'sh -c npx next build' returned a non-zero code: 1"] })!;
    expect(e.title).toBe("The package registry's certificate wasn't trusted on the server");
    expect(e.evidence).toBe("npm error request to https://registry.npmjs.org/next failed, reason: self-signed certificate in certificate chain");
    expect(e.fix).toBeNull();
  });

  it("skips npm's bookkeeping when quoting a build that failed for an unnamed reason", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): npm error A complete log of this run can be found in: /x.log", lines: ["Error: something specific broke", "npm error code 1", "npm error A complete log of this run can be found in: /x.log"] })!;
    expect(e.cause).toBe("build_failed");
    expect(e.evidence).toBe("Error: something specific broke");
  });

  it("points a missing Dockerfile at its setting and a missing copied file at the root directory", () => {
    expect(explainFailure({ ...base, buildMode: "dockerfile", reason: "build failed: Cannot locate specified Dockerfile: docker/Dockerfile" })!.fix).toMatchObject({ field: "dockerfile" });
    expect(explainFailure({ ...base, reason: "build failed: COPY failed: file not found in build context or excluded by .dockerignore: stat package.json: file does not exist" })!.fix).toMatchObject({ field: "root" });
  });

  it("falls back to the build's last line when nothing more specific shows", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 2): make: *** [all] Error 2", lines: [] })!;
    expect(e.cause).toBe("build_failed");
    expect(e.title).toBe("The build command failed (exit code 2)");
    expect(e.evidence).toBe("make: *** [all] Error 2");
  });

  it("strips colour codes before reading", () => {
    const e = explainFailure({ ...base, reason: "build failed (a step exited with code 1): x", lines: ["\u001b[31mnpm error\u001b[39m Missing script: \"build\""] })!;
    expect(e.cause).toBe("missing_script");
  });
});

describe("explainFailure: download and start", () => {
  it("separates access, a wrong name and a gone image", () => {
    expect(explainFailure({ ...base, buildMode: "image", reason: "pull failed: pull access denied for acme/web, repository does not exist or may require 'docker login'" })!.cause).toBe("image_access_denied");
    expect(explainFailure({ ...base, buildMode: "image", reason: "pull failed: manifest unknown" })!.cause).toBe("image_not_found");
    expect(explainFailure({ ...base, reason: "the image this server built for that deploy is no longer on the server; deploy the commit again to rebuild it" })!.fix?.action).toBe("deploy_again");
  });
});

describe("explainFailure: health", () => {
  it("finds the port the app actually listens on", () => {
    const e = explainFailure({ ...base, reason: "health path did not answer within 120 seconds", logTail: "> web@1.0.0 start\n> next start\n  ▲ Next.js 16.0.0\n  - Local: http://localhost:3000\n ✓ Ready in 412ms" })!;
    expect(e.cause).toBe("listens_on_other_port");
    expect(e.title).toBe("The app listens on port 3000, but V19 sends traffic to 8080");
    expect(e.fix).toEqual({ action: "settings", field: "port", label: "Use port 3000" });
  });

  it("notices an app bound to localhost only", () => {
    const e = explainFailure({ ...base, port: 3000, reason: "health path did not answer within 120 seconds", logTail: "Server listening on 127.0.0.1:3000" })!;
    expect(e.cause).toBe("listens_on_localhost");
  });

  it("says nothing answered when the app never said where it listens", () => {
    const e = explainFailure({ ...base, reason: "health path did not answer within 120 seconds", logTail: "booting…" })!;
    expect(e.cause).toBe("no_answer");
    expect(e.title).toBe("Nothing answered on port 8080");
  });

  it("names a variable the app needs", () => {
    const e = explainFailure({ ...base, reason: "the app exited (code 1)", logTail: "Error: DATABASE_URL is not set\n    at boot (/app/server.js:4:9)" })!;
    expect(e.cause).toBe("missing_variable");
    expect(e.title).toBe("The app needs DATABASE_URL, which this environment doesn't set");
    expect(e.fix).toEqual({ action: "variables", label: "Add DATABASE_URL", variable: "DATABASE_URL" });
  });

  it("doesn't take a log level for a variable name", () => {
    const e = explainFailure({ ...base, reason: "the app exited (code 1)", logTail: "ERROR config file is missing" })!;
    expect(e.cause).toBe("app_crashed");
  });

  it("points a start command at the wrong file", () => {
    const e = explainFailure({ ...base, reason: "the app exited (code 1)", logTail: "node:internal/modules/cjs/loader:1228\nError: Cannot find module '/app/dist/server.js'" })!;
    expect(e.cause).toBe("start_command_wrong");
    expect(e.fix).toMatchObject({ action: "settings", field: "build" });
  });

  it("explains a crash with its last error line", () => {
    const e = explainFailure({ ...base, reason: "the app exited (code 1)", logTail: "starting\nTypeError: cannot read properties of undefined (reading 'x')\n    at main" })!;
    expect(e.cause).toBe("app_crashed");
    expect(e.title).toBe("The app stopped right after starting (exit code 1)");
    expect(e.evidence).toContain("TypeError");
  });

  it("sends a 404 health check to its setting and a memory kill to Scaling", () => {
    const missing = explainFailure({ ...base, reason: "health path answered 404 for 30 seconds" })!;
    expect(missing.cause).toBe("health_path_missing");
    expect(missing.title).toBe("The app has no page at /healthz (it answered 404)");
    expect(explainFailure({ ...base, reason: "the app exited (code 137)" })!.fix?.action).toBe("scaling");
    expect(explainFailure({ ...base, reason: "health path answered 500 for 30 seconds", logTail: "Error: connect ECONNREFUSED 10.0.0.4:5432" })!.evidence).toContain("ECONNREFUSED");
  });

  it("returns nothing without a reason", () => {
    expect(explainFailure({ ...base, reason: null })).toBeNull();
    expect(explainFailure({ ...base, reason: "  " })).toBeNull();
  });
});

describe("announcedPort", () => {
  it("reads the common shapes", () => {
    expect(announcedPort(["Listening on port 5000"])?.port).toBe(5000);
    expect(announcedPort(["Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)"])).toMatchObject({ port: 8000, localOnly: false });
    expect(announcedPort(["server started at http://localhost:4000"])).toMatchObject({ port: 4000, localOnly: false });
    expect(announcedPort(["listening on localhost:4000"])).toMatchObject({ port: 4000, localOnly: true });
    expect(announcedPort(["hello"])).toBeNull();
  });
});
