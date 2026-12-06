import { attachDatabasePool } from "@vercel/functions";
import { NextResponse } from "next/server";
import { Pool } from "pg";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const globalForHealth = globalThis as typeof globalThis & {
  healthPool?: Pool;
};

function getPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;

  if (!globalForHealth.healthPool) {
    const pool = new Pool({
      connectionString,
      max: 1,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 5_000,
      maxLifetimeSeconds: 300,
      application_name: "bibliotheque-scientifique-health",
    });
    attachDatabasePool(pool);
    globalForHealth.healthPool = pool;
  }

  return globalForHealth.healthPool;
}

export async function GET() {
  const configured = Boolean(process.env.DATABASE_URL);

  try {
    const pool = getPool();
    if (!pool) {
      return NextResponse.json(
        {
          status: "degraded",
          service: "bibliotheque-scientifique-web",
          timestamp: new Date().toISOString(),
          database: { configured: false, connected: false },
        },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    await pool.query("SELECT 1");
    return NextResponse.json(
      {
        status: "ok",
        service: "bibliotheque-scientifique-web",
        timestamp: new Date().toISOString(),
        database: { configured, connected: true, access: "read-only" },
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Health database check failed", error);
    return NextResponse.json(
      {
        status: "degraded",
        service: "bibliotheque-scientifique-web",
        timestamp: new Date().toISOString(),
        database: { configured, connected: false },
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
