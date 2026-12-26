import fs from "fs";
import path from "path";
import { pool } from "../config/db";

async function runSetup(): Promise<void> {
  try {
    const schemaPath = path.join(__dirname, "schema.sql");
    const sql = fs.readFileSync(schemaPath, "utf-8");

    console.log("[DB Setup] Creating tables and indexes...");
    await pool.query(sql);
    console.log("[DB Setup] Schema applied successfully.");
  } catch (err) {
    console.error("[DB Setup] Failed:", (err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

runSetup();