import { pgTable, text, serial, timestamp, integer, uuid, boolean } from "drizzle-orm/pg-core";

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  password_hash: text('password_hash').notNull(),
  role: text('role').notNull().default('user'), // 'user' | 'admin'
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const nodes = pgTable('nodes', {
  id: uuid('id').defaultRandom().primaryKey(),
  address: text('address').notNull(), // e.g. http://storage-node-1:3000
  status: text('status').notNull().default('active'), // 'active' | 'offline'
  capacity: integer('capacity').notNull(), // in megabytes
  used_space: integer('used_space').notNull().default(0),
  last_heartbeat: timestamp('last_heartbeat').defaultNow().notNull(),
});

export const files = pgTable('files', {
  id: uuid('id').defaultRandom().primaryKey(),
  owner_id: uuid('owner_id').references(() => users.id).notNull(),
  filename: text('filename').notNull(),
  size: integer('size').notNull(),
  hash: text('hash').notNull(), // SHA-256 hash of file content
  status: text('status').notNull().default('uploading'), // 'uploading' | 'ready' | 'deleted'
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const fileReplicas = pgTable('file_replicas', {
  id: uuid('id').defaultRandom().primaryKey(),
  file_id: uuid('file_id').references(() => files.id).notNull(),
  node_id: uuid('node_id').references(() => nodes.id).notNull(),
  status: text('status').notNull().default('syncing'), // 'syncing' | 'ready' | 'stale'
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  user_id: uuid('user_id').references(() => users.id),
  action: text('action').notNull(),
  target: text('target'), // resource ID
  timestamp: timestamp('timestamp').defaultNow().notNull(),
});
