import 'dotenv/config'
import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16, 'JWT_ACCESS_SECRET must be at least 16 characters')
    .default('workmesh_dev_jwt_access_secret_32chars_long!'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),

  // Object Storage (auto uses S3 when AWS_ENDPOINT_URL_S3 is set, else local disk)
  STORAGE_PROVIDER: z.enum(['auto', 'local', 's3']).default('auto'),
  LOCAL_STORAGE_DIR: z.string().default(''),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  AWS_ENDPOINT_URL_S3: z.string().optional(),
  AWS_REGION: z.string().default('us-east-2'),
  NEON_STORAGE_BUCKET: z.string().default('assets'),

  // Neon AI Gateway
  NEON_AI_GATEWAY_TOKEN: z.string().optional(),
  NEON_AI_GATEWAY_BASE_URL: z.string().optional(),

  // Neon Functions
  NEON_FUNCTION_HELLO_URL: z.string().optional(),

  // AI Service
  AI_SERVICE_URL: z.string().default('http://localhost:8000'),
  INTERNAL_API_KEY: z.string().default('workmesh-internal-secret-2026-prod-xyz'),

  // Security / CORS
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:5173'),
  PUBLIC_BACKEND_URL: z.string().optional(),
  FRONTEND_URL: z.string().optional(),

  // First-Party OAuth 2.0 Connectors (optional per provider)
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  NOTION_CLIENT_ID: z.string().optional(),
  NOTION_CLIENT_SECRET: z.string().optional(),
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  ATLASSIAN_CLIENT_ID: z.string().optional(),
  ATLASSIAN_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = parsed.data
