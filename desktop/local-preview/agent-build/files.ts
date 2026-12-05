export const FILES = [
 {
  "path": "src/middleware/rateLimit.ts",
  "content": "import { Redis } from \"ioredis\";\nimport type { Request, Response, NextFunction } from \"express\";\n\nconst RATE = 100;   // tokens per second\nconst BURST = 200;  // bucket size\nconst redis = new Redis(process.env.REDIS_URL!);\n\n// Atomic token bucket: refill, then take one token.\nconst SCRIPT = `\nlocal tokens = tonumber(redis.call(\"HGET\", KEYS[1], \"t\") or ARGV[2])\nlocal last = tonumber(redis.call(\"HGET\", KEYS[1], \"ts\") or ARGV[3])\ntokens = math.min(tonumber(ARGV[2]), tokens + (ARGV[3] - last) * tonumber(ARGV[1]) / 1000)\nif tokens < 1 then return 0 end\nredis.call(\"HSET\", KEYS[1], \"t\", tokens - 1, \"ts\", ARGV[3])\nredis.call(\"PEXPIRE\", KEYS[1], 5000)\nreturn 1`;\n\nexport async function rateLimit(req: Request, res: Response, next: NextFunction) {\n  if (req.path === \"/health\") return next();\n  const key = `rl:${req.header(\"x-api-key\") ?? req.ip}`;\n  const allowed = await redis.eval(SCRIPT, 1, key, RATE, BURST, Date.now());\n  if (allowed === 1) return next();\n  res.setHeader(\"Retry-After\", \"1\");\n  res.status(429).json({ error: \"rate_limited\" });\n}\n",
  "base": ""
 },
 {
  "path": "src/app.ts",
  "content": "import express from \"express\";\nimport { payments } from \"./routes/payments\";\nimport { health } from \"./routes/health\";\nimport { rateLimit } from \"./middleware/rateLimit\";\n\nexport const app = express();\napp.use(express.json());\napp.use(\"/health\", health);\napp.use(rateLimit);\napp.use(\"/v1/payments\", payments);\n",
  "base": "import express from \"express\";\nimport { payments } from \"./routes/payments\";\nimport { health } from \"./routes/health\";\n\nexport const app = express();\napp.use(express.json());\napp.use(\"/health\", health);\napp.use(\"/v1/payments\", payments);\n"
 },
 {
  "path": "test/rateLimit.test.ts",
  "content": "import { describe, it, expect } from \"vitest\";\nimport request from \"supertest\";\nimport { app } from \"../src/app\";\n\ndescribe(\"rate limit\", () => {\n  it(\"returns 429 with Retry-After after the burst\", async () => {\n    for (let i = 0; i < 200; i++) await request(app).get(\"/v1/payments\").set(\"x-api-key\", \"k\");\n    const res = await request(app).get(\"/v1/payments\").set(\"x-api-key\", \"k\");\n    expect(res.status).toBe(429);\n    expect(res.headers[\"retry-after\"]).toBe(\"1\");\n  });\n\n  it(\"never limits /health\", async () => {\n    const res = await request(app).get(\"/health\");\n    expect(res.status).toBe(200);\n  });\n});\n",
  "base": ""
 }
];
