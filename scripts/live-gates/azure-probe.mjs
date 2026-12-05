// Prints which Azure DevOps APIs the live-test PAT can reach (status codes and counts only, never the token).
const raw = process.env.AZ_SECRET ?? "";
let pat = raw;
if (raw.trim().startsWith("{")) { const j = JSON.parse(raw); pat = j.token ?? j.pat ?? j.personalAccessToken ?? Object.values(j).find((v) => typeof v === "string" && v.length > 40) ?? ""; console.log("secret keys:", Object.keys(j)); }
const org = "https://dev.azure.com/v19-ci-sandbox";
const h = { Authorization: "Basic " + Buffer.from(":" + pat).toString("base64"), Accept: "application/json" };
const urls = [
  `${org}/_apis/projects?api-version=7.1`,
  `${org}/v19-live/_apis/pipelines?api-version=7.1`,
  `${org}/v19-live/_apis/distributedtask/environments?api-version=7.1`,
  `${org}/v19-live/_apis/serviceendpoint/endpoints?api-version=7.1`,
  `${org}/v19-live/_apis/pipelines/checks/configurations?api-version=7.1-preview.1`,
  `${org}/v19-live/_apis/git/repositories?api-version=7.1`,
  `${org}/v19-live/_apis/build/builds?$top=3&api-version=7.1`,
];
for (const u of urls) {
  const r = await fetch(u, { headers: h });
  let note = "";
  try { const j = await r.json(); note = Array.isArray(j.value) ? `count=${j.value.length} names=${j.value.map((v) => v.name ?? v.id).slice(0, 8).join(",")}` : (j.message ?? "").slice(0, 160); } catch { note = "non-json"; }
  console.log(r.status, u.replace(org, ""), note);
}
