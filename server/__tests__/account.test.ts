import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";

import { db } from "../db";
import { users, conversations, userMemories } from "@shared/schema";
import { registerRoutes } from "../routes";

test("DELETE /api/account removes only the caller's data", async () => {
  const app = express();
  app.use(express.json());
  await registerRoutes(app);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/account`;

  const make = async (label: string) => {
    const [user] = await db.insert(users).values({ email: `account-test-${label}-${Date.now()}@example.com` }).returning();
    await db.insert(conversations).values({ userId: user.id, title: label });
    await db.insert(userMemories).values({ userId: user.id, text: label });
    return user.id;
  };
  const gone = await make("gone");
  const kept = await make("kept");
  const count = async (id: string) =>
    (await db.select().from(users).where(eq(users.id, id))).length +
    (await db.select().from(conversations).where(eq(conversations.userId, id))).length +
    (await db.select().from(userMemories).where(eq(userMemories.userId, id))).length;

  try {
    assert.equal((await fetch(url, { method: "DELETE" })).status, 401);
    const token = jwt.sign({ userId: gone, email: "x@example.com" }, process.env.SESSION_SECRET!);
    const res = await fetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 204);
    assert.equal(await count(gone), 0);
    assert.equal(await count(kept), 3);
  } finally {
    await db.delete(conversations).where(eq(conversations.userId, kept));
    await db.delete(userMemories).where(eq(userMemories.userId, kept));
    await db.delete(users).where(eq(users.id, kept));
    server.close();
  }
});
