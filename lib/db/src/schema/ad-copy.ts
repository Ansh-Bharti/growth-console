import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const adCopyTable = pgTable("ad_copy_local", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  runId: text("run_id").notNull(),
  keyword: text("keyword").notNull(),
  headlines: text("headlines").notNull(), // JSON array
  descriptions: text("descriptions").notNull(), // JSON array
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertAdCopySchema = createInsertSchema(adCopyTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertAdCopy = z.infer<typeof insertAdCopySchema>;
export type AdCopy = typeof adCopyTable.$inferSelect;
