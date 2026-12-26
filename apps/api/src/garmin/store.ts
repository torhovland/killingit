import { and, eq, gt, lte } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  garminConnections,
  garminOAuthStates,
  garminPushEvents,
} from "../db/schema.js";

export interface EncryptedGarminConnection {
  garminUserId: string;
  accessTokenEncrypted: string;
  refreshTokenEncrypted: string;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date | null;
}

export interface StoredGarminConnection extends EncryptedGarminConnection {
  userId: number;
  connectedAt: Date;
  updatedAt: Date;
}

export interface GarminOAuthStateInput {
  stateHash: string;
  userId: number;
  codeVerifierEncrypted: string;
  expiresAt: Date;
}

/** Stores or replaces one account's encrypted Garmin OAuth connection. */
async function saveGarminConnection(
  userId: number,
  connection: EncryptedGarminConnection,
): Promise<void> {
  const now = new Date();
  await db
    .insert(garminConnections)
    .values({
      userId,
      garminUserId: connection.garminUserId,
      accessTokenEncrypted: connection.accessTokenEncrypted,
      refreshTokenEncrypted: connection.refreshTokenEncrypted,
      accessTokenExpiresAt: connection.accessTokenExpiresAt,
      refreshTokenExpiresAt: connection.refreshTokenExpiresAt,
      connectedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: garminConnections.userId,
      set: {
        garminUserId: connection.garminUserId,
        accessTokenEncrypted: connection.accessTokenEncrypted,
        refreshTokenEncrypted: connection.refreshTokenEncrypted,
        accessTokenExpiresAt: connection.accessTokenExpiresAt,
        refreshTokenExpiresAt: connection.refreshTokenExpiresAt,
        updatedAt: now,
      },
    });
}

/** Loads one account's encrypted connection, or null when disconnected. */
async function loadGarminConnection(
  userId: number,
): Promise<StoredGarminConnection | null> {
  const rows = await db
    .select()
    .from(garminConnections)
    .where(eq(garminConnections.userId, userId))
    .limit(1);
  const row = rows[0];
  return row === undefined ? null : toStoredConnection(row);
}

/** Loads the connection that owns one Garmin user id for push routing. */
async function loadGarminConnectionByGarminUserId(
  garminUserId: string,
): Promise<StoredGarminConnection | null> {
  const rows = await db
    .select()
    .from(garminConnections)
    .where(eq(garminConnections.garminUserId, garminUserId))
    .limit(1);
  const row = rows[0];
  return row === undefined ? null : toStoredConnection(row);
}

/** Deletes one account's connection and any queued Garmin pushes for it. */
async function deleteGarminConnection(userId: number): Promise<void> {
  const rows = await db
    .delete(garminConnections)
    .where(eq(garminConnections.userId, userId))
    .returning({ garminUserId: garminConnections.garminUserId });
  const garminUserId = rows[0]?.garminUserId;
  if (garminUserId !== undefined) {
    await deleteGarminPushEventsForUser(garminUserId);
  }
}

/** Deletes the connection for a Garmin user id (deregistration or permission). */
async function deleteGarminConnectionByGarminUserId(
  garminUserId: string,
): Promise<boolean> {
  const rows = await db
    .delete(garminConnections)
    .where(eq(garminConnections.garminUserId, garminUserId))
    .returning({ id: garminConnections.id });
  await deleteGarminPushEventsForUser(garminUserId);
  return rows.length > 0;
}

/** Removes queued push payloads for one Garmin user (disconnect/revoked). */
async function deleteGarminPushEventsForUser(
  garminUserId: string,
): Promise<void> {
  await db
    .delete(garminPushEvents)
    .where(eq(garminPushEvents.garminUserId, garminUserId));
}

/** Stores one in-flight OAuth state, removing states that already expired. */
async function saveGarminOAuthState(
  input: GarminOAuthStateInput,
): Promise<void> {
  await db
    .delete(garminOAuthStates)
    .where(lte(garminOAuthStates.expiresAt, new Date()));
  await db.insert(garminOAuthStates).values(input);
}

/**
 * Consumes a state exactly once for its owning account and returns the
 * encrypted PKCE verifier. A missing, reused, expired or other-account state
 * returns null.
 */
async function consumeGarminOAuthState(
  stateHash: string,
  userId: number,
): Promise<string | null> {
  const rows = await db
    .delete(garminOAuthStates)
    .where(
      and(
        eq(garminOAuthStates.stateHash, stateHash),
        eq(garminOAuthStates.userId, userId),
        gt(garminOAuthStates.expiresAt, new Date()),
      ),
    )
    .returning({
      codeVerifierEncrypted: garminOAuthStates.codeVerifierEncrypted,
    });
  return rows[0]?.codeVerifierEncrypted ?? null;
}

/** Removes all OAuth states for an account (for example on disconnect). */
async function deleteGarminOAuthStatesForUser(userId: number): Promise<void> {
  await db
    .delete(garminOAuthStates)
    .where(eq(garminOAuthStates.userId, userId));
}

type GarminConnectionRow = typeof garminConnections.$inferSelect;

function toStoredConnection(row: GarminConnectionRow): StoredGarminConnection {
  return {
    userId: row.userId,
    garminUserId: row.garminUserId,
    accessTokenEncrypted: row.accessTokenEncrypted,
    refreshTokenEncrypted: row.refreshTokenEncrypted,
    accessTokenExpiresAt: row.accessTokenExpiresAt,
    refreshTokenExpiresAt: row.refreshTokenExpiresAt,
    connectedAt: row.connectedAt,
    updatedAt: row.updatedAt,
  };
}

/** The database-backed connection and OAuth-state store, injectable for tests. */
export interface GarminStore {
  saveConnection: typeof saveGarminConnection;
  loadConnection: typeof loadGarminConnection;
  loadConnectionByGarminUserId: typeof loadGarminConnectionByGarminUserId;
  deleteConnection: typeof deleteGarminConnection;
  deleteConnectionByGarminUserId: typeof deleteGarminConnectionByGarminUserId;
  deletePushEventsForUser: typeof deleteGarminPushEventsForUser;
  saveOAuthState: typeof saveGarminOAuthState;
  consumeOAuthState: typeof consumeGarminOAuthState;
  deleteOAuthStatesForUser: typeof deleteGarminOAuthStatesForUser;
}

export const dbGarminStore: GarminStore = {
  saveConnection: saveGarminConnection,
  loadConnection: loadGarminConnection,
  loadConnectionByGarminUserId: loadGarminConnectionByGarminUserId,
  deleteConnection: deleteGarminConnection,
  deleteConnectionByGarminUserId: deleteGarminConnectionByGarminUserId,
  deletePushEventsForUser: deleteGarminPushEventsForUser,
  saveOAuthState: saveGarminOAuthState,
  consumeOAuthState: consumeGarminOAuthState,
  deleteOAuthStatesForUser: deleteGarminOAuthStatesForUser,
};
